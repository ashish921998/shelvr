import { expect, it } from "vitest";

import { SAMPLE_CITY } from "./sampleCity";

const UNITS_PER_KM = 39;
const MAX_WALK_KM = 1.5;
const STREET_FACTOR = 1.3;
const WALK_KMH = 4.8;

const SPOTS = {
  Prado: { x: 262, y: 295 },
  Manteigaria: { x: 236, y: 280 },
};

it("plans the sample evening the way Plan a date does", () => {
  const [dinner, after] = SAMPLE_CITY.evening.stops;
  expect(dinner.slot).toBe("Dinner");
  expect(after.slot).toBe("Drinks or dessert");

  const from = SPOTS[dinner.name];
  const to = SPOTS[after.name];
  const km = Math.hypot(from.x - to.x, from.y - to.y) / UNITS_PER_KM;
  expect(km).toBeLessThanOrEqual(MAX_WALK_KM);
  expect(SAMPLE_CITY.evening.walkMinutes).toBe(
    Math.round(((km * STREET_FACTOR) / WALK_KMH) * 60),
  );
});
