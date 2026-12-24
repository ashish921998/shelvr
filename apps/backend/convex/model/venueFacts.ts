import { type Infer, v } from "convex/values";

import {
  FIELD_GROUPS,
  type FieldGroup,
  fieldsFor,
  type FieldValue,
} from "./fieldProvenance";
import {
  DIETARY,
  placeDetailValidators,
  validDetail,
} from "./placeDetailsFields";
import { readHours, readTimezone } from "./venueHours";
import {
  asFields,
  attempt,
  isUnsafeText,
  join,
  read,
  readContext,
  readUrl,
  refuse,
  type Rejection,
  type RejectReason,
  type SourceContext,
  strayReason,
  tidySpaces,
} from "./venueObservation";

type DetailValidators = typeof placeDetailValidators;

const FACT_READERS = {
  hours: readHours,
  priceLevel: readPriceLevel,
  costPerPerson: readCost,
  visitMinutes: (input: unknown) =>
    readDetail("visitMinutes", input, "out_of_range"),
  dietary: readDietary,
  accessibility: (input: unknown) =>
    readDetail("accessibility", input, "empty"),
  seating: (input: unknown) => readDetail("seating", input, "empty"),
  reservations: (input: unknown) =>
    readDetail("reservations", input, "invalid_value"),
  walkIns: (input: unknown) => readDetail("walkIns", input, "invalid_value"),
  booking: readBooking,
  menuUrl: (input: unknown) =>
    readUrl(read(placeDetailValidators.menuUrl, input, "menuUrl"), "menuUrl"),
} satisfies Record<string, (input: unknown) => FieldValue>;

export type FactField = keyof typeof FACT_READERS;

export type VenueFactProposal = SourceContext<"official"> & {
  hoursTimezone?: string;
  groups: { field: FieldGroup; values: Record<string, FieldValue> }[];
};

export type VenueFactsResult = {
  proposal: VenueFactProposal | null;
  unknown: FactField[];
  rejections: Rejection[];
};

export function normalizeVenueFacts(
  input: unknown,
  venue: { timezone?: string },
): VenueFactsResult {
  const rejections: Rejection[] = [];
  const opened = attempt(rejections, () => {
    const { fields, context } = readContext(input, "official", [
      "timezone",
      "facts",
    ]);
    return {
      context,
      statedZone: fields.timezone,
      facts: asFields(fields.facts, "facts"),
    };
  });
  if (opened === undefined) return { proposal: null, unknown: [], rejections };

  const { context, statedZone, facts } = opened;
  const values: Record<string, FieldValue> = {};
  const unknown: FactField[] = [];
  let hoursTimezone: string | undefined;
  for (const key of Object.keys(facts).sort()) {
    const value = facts[key];
    if (!isFactField(key))
      attempt(rejections, () =>
        refuse(strayReason(key, "unsupported_field"), join("facts", key)),
      );
    else if (value === "unknown") unknown.push(key);
    else if (value !== undefined) {
      const fact = attempt(rejections, () => {
        if (value === null) refuse("cannot_clear", key);
        if (key === "hours")
          hoursTimezone = readTimezone(venue.timezone, statedZone);
        return FACT_READERS[key](value);
      });
      if (fact !== undefined) values[key] = fact;
    }
  }

  const groups = groupValues(values);
  return {
    proposal:
      groups.length === 0
        ? null
        : {
            ...context,
            ...(values.hours === undefined ? {} : { hoursTimezone }),
            groups,
          },
    unknown,
    rejections,
  };
}

const isFactField = (key: string): key is FactField =>
  Object.hasOwn(FACT_READERS, key);

function groupValues(
  values: Record<string, FieldValue>,
): VenueFactProposal["groups"] {
  return FIELD_GROUPS.flatMap((field) => {
    const held = (fieldsFor(field) ?? []).filter((key) =>
      Object.hasOwn(values, key),
    );
    return held.length === 0
      ? []
      : [
          {
            field,
            values: Object.fromEntries(held.map((key) => [key, values[key]])),
          },
        ];
  });
}

function readDetail<K extends keyof DetailValidators>(
  key: K,
  input: unknown,
  reason: RejectReason,
): Infer<DetailValidators[K]> {
  const value = read(placeDetailValidators[key], input, key);
  return validDetail(key, value) ? value : refuse(reason, key);
}

function readPriceLevel(input: unknown): number {
  const level = read(v.number(), input, "priceLevel");
  return [1, 2, 3, 4].includes(level)
    ? level
    : refuse("out_of_range", "priceLevel");
}

function readCost(input: unknown) {
  const cost = read(
    placeDetailValidators.costPerPerson,
    input,
    "costPerPerson",
  );
  if (!validDetail("costPerPerson", { ...cost, min: 0, max: 0 }))
    refuse("invalid_currency", "costPerPerson.currency");
  if (!validDetail("costPerPerson", cost))
    refuse("out_of_range", "costPerPerson");
  return cost;
}

function readDietary(input: unknown): string[] {
  const words = read(placeDetailValidators.dietary, input, "dietary");
  if (words.length === 0) refuse("empty", "dietary");
  const listed = DIETARY.filter((word) => words.includes(word)).sort();
  if (listed.length !== new Set(words).size) refuse("unknown_word", "dietary");
  return listed;
}

function readBooking(input: unknown) {
  const booking = read(placeDetailValidators.booking, input, "booking");
  const url = readUrl(booking.url, "booking.url");
  const provider =
    booking.provider === undefined ? undefined : tidySpaces(booking.provider);
  const tidied = { url, ...(provider === undefined ? {} : { provider }) };
  return validDetail("booking", tidied) && !isUnsafeText(provider ?? "")
    ? tidied
    : refuse("invalid_value", "booking.provider");
}
