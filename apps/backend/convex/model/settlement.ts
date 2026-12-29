import { v, type Infer, type ObjectType } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import {
  articleMediaValidator,
  enrichmentValidator,
  failureReasonValidator,
  intentValidator,
  normalizePlaces,
  savedPlaceKey,
  normalizePlaceCuisines,
  normalizePlaceLocations,
  placeCuisinesValidator,
  placeLocationsValidator,
  postMediaValidator,
} from "./itemFields";
import { placeKey } from "./plan";
import { buildSearchText } from "./searchText";
import { readStatedArea } from "./tripCountries";

const readingValidator = v.object({
  title: v.optional(v.string()),
  description: v.optional(v.string()),
  content: v.optional(v.string()),
  siteName: v.optional(v.string()),
  author: v.optional(v.string()),
  heroImageUrl: v.optional(v.string()),
  media: v.optional(v.array(postMediaValidator)),
  articleMedia: v.optional(v.array(articleMediaValidator)),
  storageId: v.optional(v.id("_storage")),
  aspectRatio: v.optional(v.number()),
  enrichment: v.optional(enrichmentValidator),
  stepFailed: v.optional(v.boolean()),
});

const classificationValidator = v.object({
  title: v.optional(v.string()),
  description: v.string(),
  tags: v.array(v.string()),
  intents: v.optional(v.array(intentValidator)),
  cities: v.optional(v.array(v.string())),
  places: v.optional(v.array(v.string())),
  placeLocations: v.optional(placeLocationsValidator),
  placeCuisines: v.optional(placeCuisinesValidator),
  placesHeard: v.optional(v.boolean()),
});

export type Reading = Infer<typeof readingValidator>;
export type Classification = Infer<typeof classificationValidator>;

export const runFields = {
  reading: readingValidator,
  classification: v.optional(classificationValidator),
};

export type Settlement = ObjectType<typeof runFields>;

export type ItemPatch = Partial<Omit<Doc<"items">, "_id" | "_creationTime">>;

type Words = {
  title: string | undefined;
  description: string;
  tags: string[];
  intents: Doc<"items">["intents"];
  cities: string[] | undefined;
  places: string[] | undefined;
  placeLocations: Doc<"items">["placeLocations"];
  placeCuisines: Doc<"items">["placeCuisines"];
  placesHeard: boolean | undefined;
};

function readingWords(item: Doc<"items">, reading: Reading): Words {
  return {
    title: reading.title,
    description: reading.description || (item.description ?? ""),
    tags: item.tags,
    intents: item.intents ?? [],
    cities: item.cities,
    places: item.places,
    placeLocations: item.placeLocations,
    placeCuisines: item.placeCuisines,
    placesHeard: item.placesHeard,
  };
}

function classifiedWords(
  reading: Reading,
  classification: Classification,
): Words {
  return {
    title: classification.title,
    description: classification.description,
    tags: classification.tags,
    intents: classification.intents,
    cities: classification.cities,
    places:
      classification.places === undefined
        ? undefined
        : normalizePlaces(classification.places, classification.cities),
    placesHeard: classification.placesHeard,
    placeLocations:
      classification.placeLocations === undefined
        ? undefined
        : normalizePlaceLocations(
            classification.placeLocations,
            classification.places,
            classification.cities,
          ),
    placeCuisines:
      classification.places === undefined ||
      classification.placeCuisines === undefined
        ? undefined
        : normalizePlaceCuisines(
            classification.placeCuisines,
            classification.places,
            classification.cities,
          ),
  };
}

function settledWords(
  item: Doc<"items">,
  { reading, classification }: Settlement,
  aiAllowed: boolean,
): Words {
  return classification !== undefined && aiAllowed
    ? classifiedWords(reading, classification)
    : readingWords(item, reading);
}

function settledTitle(item: Doc<"items">, words: Words): string | undefined {
  return item.titleSource === "user" && item.title !== undefined
    ? item.title
    : (words.title ?? item.title);
}

function keepEditedPlaces(item: Doc<"items">, words: Words): void {
  words.cities = item.cities ?? [];
  words.places = item.places ?? [];
  words.placeLocations = item.placeLocations;
  words.placeCuisines = item.placeCuisines;
  const maps = (item.intents ?? []).filter(
    (intent) => intent.kind === "open_maps",
  );
  const others = words.intents?.filter((intent) => intent.kind !== "open_maps");
  words.intents = maps.length > 0 ? [...(others ?? []), ...maps] : others;
}

/** A key set to `undefined` removes that field from the row, hence the `??` fallbacks and conditional spreads. */
export function completionPatch(
  item: Doc<"items">,
  run: Settlement,
  aiAllowed: boolean,
): ItemPatch {
  const { reading } = run;
  const words = settledWords(item, run, aiAllowed);
  if (item.placesEdited) keepEditedPlaces(item, words);
  const title = settledTitle(item, words);
  const earlier = item.enrichment === "partial" ? item : undefined;
  const content = reading.content || earlier?.content;
  return {
    title,
    description: words.description,
    tags: words.tags,
    content,
    siteName: reading.siteName,
    author: reading.author ?? earlier?.author,
    heroImageUrl: reading.heroImageUrl ?? earlier?.heroImageUrl,
    media: reading.media ?? earlier?.media,
    articleMedia: reading.articleMedia,
    ...(reading.storageId !== undefined
      ? { storageId: reading.storageId }
      : {}),
    aspectRatio:
      reading.aspectRatio ??
      (reading.heroImageUrl ? undefined : earlier?.aspectRatio),
    intents: words.intents,
    ...(words.cities !== undefined ? { cities: words.cities } : {}),
    ...(words.places !== undefined
      ? { places: words.places, placeCuisines: words.placeCuisines }
      : {}),
    ...replaceCluesAndDropTheirPins(item, words),
    ...(words.placesHeard !== undefined
      ? { placesHeard: words.placesHeard }
      : {}),
    status: "ready",
    enrichment:
      earlier &&
      !earlier.stepFailed &&
      !reading.content &&
      reading.enrichment === "no_article"
        ? "partial"
        : reading.enrichment,
    stepFailed: reading.stepFailed,
    failureReason: undefined,
    searchText: buildSearchText({
      title,
      cities: words.cities ?? item.cities,
      places: words.places ?? item.places,
      placePins: item.placePins,
      description: words.description,
      tags: words.tags,
      siteName: reading.siteName,
      note: item.note,
      content,
    }),
  };
}

function replaceCluesAndDropTheirPins(
  item: Doc<"items">,
  words: Words,
): ItemPatch {
  if (item.placesEdited || words.placeLocations === undefined) return {};
  const cities = words.cities ?? item.cities;
  const key = (name: string) => savedPlaceKey(name, cities);
  const agreesWithPin = (hint: { name: string; location: string }) => {
    const { towns } = readStatedArea(hint.location);
    const pin = item.placePins?.find(
      ({ name }) => key(name) === key(hint.name),
    );
    return towns.every((town) => town === placeKey(pin?.city ?? ""));
  };
  const changed = new Set(
    words.placeLocations
      .filter(
        (hint) =>
          !agreesWithPin(hint) &&
          !item.placeLocations?.some(
            (old) =>
              key(old.name) === key(hint.name) &&
              old.location === hint.location,
          ),
      )
      .map((hint) => key(hint.name)),
  );
  const changedPin = (pin: NonNullable<Doc<"items">["placePins"]>[number]) =>
    changed.has(key(pin.name));
  return {
    placeLocations: words.placeLocations,
    ...(item.placePins?.some(changedPin)
      ? {
          placePins: item.placePins.filter((pin) => !changedPin(pin)),
        }
      : {}),
  };
}

/**
 * A failed run writes only how it ended; the save keeps what earlier runs gave it.
 * Null once the run has settled the save ready: a later step's error is not the save's.
 */
export function failurePatch(
  item: Doc<"items">,
  reason: Infer<typeof failureReasonValidator>,
): ItemPatch | null {
  if (item.status === "ready") return null;
  if (item.enrichment === "partial") return { status: "ready" };
  return { status: "failed", failureReason: reason };
}
