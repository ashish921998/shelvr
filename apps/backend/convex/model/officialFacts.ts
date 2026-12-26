import { normalizeExternalUrl } from "./externalUrl";
import { readOfficialHours, UNREADABLE } from "./officialHours";
import {
  type AttributionProblem,
  findVenue,
  type KnownVenue,
} from "./officialVenue";
import { foldedSearchName } from "./placeName";
import {
  hasType,
  isNode,
  list,
  localName,
  readNodes,
  type SchemaNode,
} from "./schemaOrg";
import { stableJson } from "./stableJson";
import { statedTypes } from "./venueCategory";
import type { FactField } from "./venueFacts";

export type PageProblem = AttributionProblem | "no_data" | "malformed_data";

export type OfficialFacts = {
  facts: Partial<Record<FactField, unknown>>;
  unreadable: FactField[];
  types: string[];
};

type Read<T> = T | typeof UNREADABLE | undefined;
type Interval = { min: number; max: number };

const RESERVE_ACTION = new Set(["ReserveAction"]);

const DIETS = new Map([
  ["VegetarianDiet", "vegetarian"],
  ["VeganDiet", "vegan"],
  ["HalalDiet", "halal"],
  ["KosherDiet", "kosher"],
  ["GlutenFreeDiet", "gluten_free"],
]);

const FEATURES = new Map(
  Object.entries({
    "walk ins": "walkIns",
    "walk ins welcome": "walkIns",
    "walk ins accepted": "walkIns",
    "indoor seating": "seating.indoor",
    "outdoor seating": "seating.outdoor",
    "step free entrance": "accessibility.stepFreeEntrance",
    "wheelchair accessible entrance": "accessibility.stepFreeEntrance",
    "accessible restroom": "accessibility.accessibleRestroom",
    "wheelchair accessible restroom": "accessibility.accessibleRestroom",
    "wheelchair accessible toilet": "accessibility.accessibleRestroom",
    "accessible seating": "accessibility.accessibleSeating",
    "wheelchair accessible seating": "accessibility.accessibleSeating",
    "vegetarian options": "dietary.vegetarian",
    "vegan options": "dietary.vegan",
    "halal options": "dietary.halal",
    "kosher options": "dietary.kosher",
    "gluten free options": "dietary.gluten_free",
  }),
);

const FEATURE_KEYS = new Set(["@type", "@id", "name", "value"]);
const FLAG_FIELDS = ["seating", "accessibility"] as const;

export function readOfficialFacts(
  blocks: readonly string[],
  venue: KnownVenue,
  { pageUrl, today }: { pageUrl: string; today: string },
): OfficialFacts | { problem: PageProblem } {
  if (blocks.length === 0) return { problem: "no_data" };
  const nodes = readNodes(blocks, pageUrl);
  if (nodes === null) return { problem: "malformed_data" };
  const found = findVenue(nodes, venue, pageUrl);
  if ("problem" in found) return found;
  const { node } = found;
  const read: Partial<Record<FactField, Read<unknown>>> = {
    ...readBooking(node, pageUrl),
    ...readFeatures(node),
    hours: readOfficialHours(node, today),
    menuUrl: readMenu(node, pageUrl),
    visitMinutes: readVisit(node),
    costPerPerson: readCost(node),
    priceLevel: list(node.priceRange).length > 0 ? UNREADABLE : undefined,
  };
  const facts: OfficialFacts["facts"] = {};
  const unreadable: FactField[] = [];
  for (const [key, value] of Object.entries(read)) {
    const field = key as FactField;
    if (value === UNREADABLE) unreadable.push(field);
    else if (value !== undefined) facts[field] = value;
  }
  return { facts, unreadable: unreadable.sort(), types: statedTypes(node) };
}

function agreed<T>(values: readonly Read<T>[]): Read<T> {
  const stated = values.filter((value) => value !== undefined);
  if (stated.includes(UNREADABLE)) return UNREADABLE;
  return new Set(stated.map(stableJson)).size > 1 ? UNREADABLE : stated[0];
}

function readTruth(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  const word = localName(value)?.trim().toLowerCase();
  if (word === "true" || word === "yes") return true;
  return word === "false" || word === "no" ? false : undefined;
}

function readLink(value: unknown, pageUrl: string): string | typeof UNREADABLE {
  if (typeof value !== "string" || /[{}\s]/.test(value.trim()))
    return UNREADABLE;
  if (!/^(?:https:\/\/|\/(?!\/))/i.test(value.trim())) return UNREADABLE;
  try {
    return normalizeExternalUrl(new URL(value.trim(), pageUrl).href);
  } catch {
    return UNREADABLE;
  }
}

function readMenu(node: SchemaNode, pageUrl: string): Read<string> {
  return agreed(
    [...list(node.hasMenu), ...list(node.menu)].map((menu) =>
      readLink(isNode(menu) ? menu.url : menu, pageUrl),
    ),
  );
}

function readBooking(node: SchemaNode, pageUrl: string) {
  const answers = list(node.acceptsReservations).map((value) => {
    const accepts = readTruth(value);
    return accepts === undefined
      ? { accepts: true, link: readLink(value, pageUrl) }
      : { accepts, link: undefined };
  });
  const actions = list(node.potentialAction).filter(
    (action): action is SchemaNode =>
      isNode(action) && hasType(action, RESERVE_ACTION),
  );
  const targets = actions.flatMap((action) => {
    const stated = list(action.target);
    return stated.length === 0 ? [undefined] : stated;
  });
  const link = agreed([
    ...answers.map((answer) => answer.link),
    ...targets.map((target) =>
      readLink(
        isNode(target) ? (target.urlTemplate ?? target.url) : target,
        pageUrl,
      ),
    ),
  ]);
  const accepts = agreed(answers.map((answer) => answer.accepts));
  const contradicts =
    link !== undefined && answers.some((answer) => !answer.accepts);
  const unread = answers.some((answer) => answer.link === UNREADABLE);
  return {
    booking:
      contradicts || link === UNREADABLE
        ? UNREADABLE
        : link === undefined
          ? undefined
          : { url: link },
    reservations:
      contradicts || unread || accepts === UNREADABLE
        ? UNREADABLE
        : accepts === undefined
          ? undefined
          : accepts
            ? "accepted"
            : "not_taken",
  };
}

function readFeatures(node: SchemaNode) {
  const said = new Map<string, Read<boolean>[]>();
  const say = (key: string, value: Read<boolean>) => {
    const answers = said.get(key) ?? [];
    answers.push(value);
    said.set(key, answers);
  };
  for (const feature of list(node.amenityFeature)) {
    if (!isNode(feature) || typeof feature.name !== "string") continue;
    const key = FEATURES.get(foldedSearchName(feature.name));
    if (key === undefined || list(feature.value).length === 0) continue;
    const isPlain = Object.keys(feature).every((name) =>
      FEATURE_KEYS.has(name),
    );
    say(key, (isPlain ? readTruth(feature.value) : undefined) ?? UNREADABLE);
  }
  for (const diet of list(node.suitableForDiet)) {
    const word = DIETS.get(localName(diet) ?? "");
    if (word !== undefined) say(`dietary.${word}`, true);
  }
  const flags = (field: string): Read<Record<string, boolean>> => {
    const values: Record<string, boolean> = {};
    for (const [key, answers] of said) {
      const [group, flag] = key.split(".");
      if (group !== field || flag === undefined) continue;
      const value = agreed(answers);
      if (value === UNREADABLE) return UNREADABLE;
      if (value !== undefined) values[flag] = value;
    }
    return Object.keys(values).length > 0 ? values : undefined;
  };
  const diets = flags("dietary");
  const offered =
    diets === undefined || diets === UNREADABLE
      ? diets
      : Object.keys(diets).filter((word) => diets[word]);
  return {
    walkIns: agreed(said.get("walkIns") ?? []),
    ...Object.fromEntries(FLAG_FIELDS.map((field) => [field, flags(field)])),
    dietary:
      Array.isArray(offered) && offered.length === 0 ? undefined : offered,
  };
}

function readAmount(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
  if (value === undefined || value === null) return undefined;
  return typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim())
    ? Number(value)
    : NaN;
}

function readInterval(
  exact: unknown,
  low: unknown,
  high: unknown,
): Interval | typeof UNREADABLE {
  const [value, min, max] = [exact, low, high].map(readAmount);
  const interval =
    value === undefined
      ? { min, max }
      : min === undefined && max === undefined
        ? { min: value, max: value }
        : undefined;
  return interval?.min !== undefined &&
    interval.max !== undefined &&
    interval.min <= interval.max
    ? { min: interval.min, max: interval.max }
    : UNREADABLE;
}

const MINUTES_PER = new Map<unknown, number>([
  ["MIN", 1],
  ["HUR", 60],
]);

const VISIT_KEYS = new Set(
  "@type @id name value minValue maxValue unitCode".split(" "),
);

function readVisit(node: SchemaNode): Read<Interval> {
  const durations = list(node.timeRequired).map((value) => {
    const match =
      typeof value === "string"
        ? /^PT(?=\d)(?:(\d{1,2})H)?(?:(\d{1,3})M)?$/.exec(value)
        : null;
    if (match === null) return UNREADABLE;
    const total = Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0);
    return { min: total, max: total };
  });
  const properties = list(node.additionalProperty).flatMap<
    Interval | typeof UNREADABLE
  >((property) => {
    if (!isNode(property) || typeof property.name !== "string") return [];
    if (foldedSearchName(property.name) !== "visit duration") return [];
    if (!Object.keys(property).every((key) => VISIT_KEYS.has(key)))
      return [UNREADABLE];
    const unit = MINUTES_PER.get(property.unitCode);
    const interval = readInterval(
      property.value,
      property.minValue,
      property.maxValue,
    );
    return unit === undefined || interval === UNREADABLE
      ? [UNREADABLE]
      : [{ min: interval.min * unit, max: interval.max * unit }];
  });
  return agreed<Interval>([...durations, ...properties]);
}

const PRICE_KEYS = new Set(
  "@type @id price minPrice maxPrice priceCurrency unitText".split(" "),
);

function readCost(node: SchemaNode): Read<Interval & { currency: string }> {
  const offers = [...list(node.makesOffer), ...list(node.offers)].filter(
    isNode,
  );
  const prices = offers.flatMap((offer) => {
    const plain = Object.keys(offer).every(
      (key) => key === "priceSpecification" || PRICE_KEYS.has(key),
    );
    return [offer, ...list(offer.priceSpecification)]
      .filter(isNode)
      .filter(({ unitText }) =>
        ["person", "per person"].includes(
          typeof unitText === "string" ? foldedSearchName(unitText) : "",
        ),
      )
      .map((price) => ({ price, plain }));
  });
  return agreed(
    prices.map(({ price, plain }) => {
      const { priceSpecification: _, ...own } = price;
      const interval = readInterval(own.price, own.minPrice, own.maxPrice);
      return plain &&
        Object.keys(own).every((key) => PRICE_KEYS.has(key)) &&
        interval !== UNREADABLE &&
        typeof own.priceCurrency === "string"
        ? { ...interval, currency: own.priceCurrency }
        : UNREADABLE;
    }),
  );
}
