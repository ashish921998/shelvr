import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { readyPlaceSavesNewestFirst } from "./items";
import type { QueryCtx } from "./_generated/server";
import { authedQuery } from "./model/auth";
import { cuisineValidator } from "./model/itemFields";
import {
  mergeVenueKinds,
  placeKinds,
  type Cuisine,
  type PlaceKind,
} from "./model/placeKinds";
import { soleCity } from "./model/passport";
import type { PlaceSave } from "./model/savePlaces";
import { cityKey, uniquePlacePins } from "./model/trip";

/** Arrays a function returns hold at most 8192 values; a pin is 30 per save at most. */
const MAX_MAP_PLACES = 3000;

const mapPlaceValidator = v.object({
  itemId: v.id("items"),
  name: v.string(),
  lat: v.number(),
  lng: v.number(),
  city: v.optional(v.string()),
  appleId: v.optional(v.string()),
  /** Apple's point-of-interest category, which picks the pin's icon. */
  category: v.optional(v.string()),
  cuisine: v.optional(cuisineValidator),
  /** Ids from `PLACE_KINDS`; a client skips an id it has no label for. */
  kinds: v.array(v.string()),
  imageUrl: v.optional(v.string()),
});

type MapPlace = {
  itemId: Id<"items">;
  name: string;
  lat: number;
  lng: number;
  city?: string;
  appleId?: string;
  category?: string;
  cuisine?: Cuisine;
  kinds: PlaceKind[];
  imageUrl?: string;
};

type SavedPin = MapPlace & {
  cityFromSave?: string;
  identified?: Pick<MapPlace, "name" | "lat" | "lng" | "city">;
};

function mergeVenue(kept: SavedPin, repeat: SavedPin): SavedPin {
  const merged = mergeVenueKinds(kept, repeat);
  if (kept.itemId === repeat.itemId) merged.identified ??= repeat.identified;
  const { cityFromSave: city } = kept;
  const other = repeat.cityFromSave;
  if (!city || !other || cityKey(city) === cityKey(other)) return merged;
  return { ...merged, cityFromSave: undefined };
}

async function saveImages(
  ctx: QueryCtx,
  saves: readonly PlaceSave[],
  shown: ReadonlySet<Id<"items">>,
): Promise<Map<Id<"items">, string>> {
  const entries = await Promise.all(
    saves
      .filter((save) => shown.has(save._id))
      .map(async (save) => {
        const url =
          save.storageId === undefined
            ? null
            : await ctx.storage.getUrl(save.storageId);
        return url ? ([save._id, url] as const) : null;
      }),
  );
  return new Map(entries.filter((entry) => entry !== null));
}

/** Every mapped place across the caller's ready saves, newest save first, one entry per spot. */
export const listMapPlaces = authedQuery({
  args: {},
  returns: v.array(mapPlaceValidator),
  handler: async (ctx) => {
    const saves = await readyPlaceSavesNewestFirst(ctx, ctx.userId);
    const pins: SavedPin[] = [];
    for (const item of saves) {
      const only = soleCity(item.cities);
      for (const pin of item.placePins ?? []) {
        const point = {
          name: pin.name,
          lat: pin.lat,
          lng: pin.lng,
          ...(pin.city ? { city: pin.city } : {}),
        };
        pins.push({
          itemId: item._id,
          ...point,
          cityFromSave: pin.city || only,
          ...(pin.appleId ? { appleId: pin.appleId, identified: point } : {}),
          ...(pin.category ? { category: pin.category } : {}),
          ...(pin.cuisine ? { cuisine: pin.cuisine } : {}),
          kinds: placeKinds(pin.category, item.tags, pin.cuisine),
        });
      }
    }
    // One venue across saves, by the city page's identity rules: it keeps the newest save and every
    // kind any of its saves gave it, and the first category any of them found.
    const shown = uniquePlacePins(pins, mergeVenue).slice(0, MAX_MAP_PLACES);
    const images = await saveImages(
      ctx,
      saves,
      new Set(shown.map((pin) => pin.itemId)),
    );
    return shown.map(({ cityFromSave, identified, ...pin }) => {
      const city = identified?.city ?? pin.city ?? cityFromSave;
      const imageUrl = images.get(pin.itemId);
      return {
        ...pin,
        ...identified,
        ...(city ? { city } : {}),
        ...(imageUrl === undefined ? {} : { imageUrl }),
      };
    });
  },
});
