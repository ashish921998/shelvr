import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { normalizePlaceName } from "./itemFields";

const CITIES = ["Lisbon", "Washington, D.C", "St. Louis, MO"];
const VENUES = ["Cafe Alba", "Bar Beta", "Lisbon Cafe", "Cafe Lisbon"];
const SOURCES = (city: string) => [[city], [city, "Porto"], [], ["Porto"]];

const tidy = (text: string) =>
  text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.,;:!?]+$/, "")
    .trim();

describe("normalizePlaceName", () => {
  it("drops a trailing source city only when the save names exactly one city, and is idempotent", () => {
    let stripped = 0;
    let kept = 0;
    fc.assert(
      fc.property(
        fc.constantFrom(...CITIES),
        fc.constantFrom(...VENUES),
        fc.constantFrom("none", "plain", "upper", "spaced", "dotted"),
        fc.constantFrom(0, 1, 2, 3),
        (city, venue, suffix, sourceKind) => {
          const raw = {
            none: venue,
            plain: `${venue}, ${city}`,
            upper: `${venue}, ${city.toUpperCase()}`,
            spaced: `  ${venue} ,   ${city}  `,
            dotted: `${venue}, ${city}.`,
          }[suffix];
          const cities = SOURCES(city)[sourceKind];
          const named =
            suffix !== "none" && sourceKind <= 1 && cities.length === 1;
          const expected = named ? tidy(venue) : tidy(raw);
          const result = normalizePlaceName(raw, cities);
          expect(result).toBe(expected);
          expect(normalizePlaceName(result, cities)).toBe(result);
          if (named) stripped++;
          else if (suffix !== "none") kept++;
        },
      ),
      { numRuns: 300 },
    );
    expect(stripped).toBeGreaterThan(0);
    expect(kept).toBeGreaterThan(0);
  });
});
