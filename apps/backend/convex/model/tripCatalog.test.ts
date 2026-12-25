import { describe, expect, it } from "vitest";
import {
  type CatalogTripPlace,
  keepOpenStops,
  nearSaves,
  shownStarts,
} from "./tripCatalog";
import type { PlannedStop } from "./tripSuggest";

const spot = (steps: number) => ({ lat: 38.711 + steps * 0.001, lng: -9.142 });
const hours = (days: number[], opens = 9, closes = 20) => ({
  weekly: days.map((day) => ({
    day,
    ranges: [{ opens: opens * 60, closes: closes * 60 }],
  })),
});
const museum = (
  name: string,
  steps: number,
  open?: ReturnType<typeof hours>,
): CatalogTripPlace => ({
  name,
  ...spot(steps),
  category: "Museum",
  tags: [],
  interest: "culture",
  ...(open ? { hours: open } : {}),
});
const stopOf = (
  place: CatalogTripPlace,
  source: PlannedStop["source"] = "suggested",
): PlannedStop => ({
  source,
  name: place.name,
  lat: place.lat,
  lng: place.lng,
  category: place.category,
});
const names = (stops: PlannedStop[]) => stops.map((stop) => stop.name);
const MONDAY = { startDate: "2027-01-11" };
const NOT_MONDAY = [2, 3, 4, 5, 6, 7];

describe("keepOpenStops", () => {
  it("trades two days' places when each is open on the other's day", () => {
    const a = museum("A", 0, hours(NOT_MONDAY));
    const b = museum("B", 1, hours([1, 2]));
    const { days, unplanned } = keepOpenStops(
      { days: [[stopOf(a)], [stopOf(b)]], unplanned: [] },
      [a, b],
      MONDAY,
    );
    expect(days.map(names)).toEqual([["B"], ["A"]]);
    expect(unplanned).toEqual([]);
  });

  it("puts an open place of the same kind in and keeps the closed one unplanned", () => {
    const a = museum("A", 0, hours(NOT_MONDAY));
    const b = museum("B", 1, hours([1]));
    const { days, unplanned } = keepOpenStops(
      { days: [[stopOf(a)]], unplanned: [] },
      [a, b],
      MONDAY,
    );
    expect(days.map(names)).toEqual([["B"]]);
    expect(names(unplanned)).toEqual(["A"]);
  });

  it("moves a closed place out when nothing can stand in", () => {
    const a = museum("A", 0, hours(NOT_MONDAY));
    const { days, unplanned } = keepOpenStops(
      { days: [[stopOf(a)]], unplanned: [] },
      [a],
      MONDAY,
    );
    expect(days).toEqual([[]]);
    expect(names(unplanned)).toEqual(["A"]);
  });

  it("never moves the person's own place", () => {
    const a = museum("A", 0, hours(NOT_MONDAY));
    const layout = { days: [[stopOf(a, "save")]], unplanned: [] };
    expect(keepOpenStops(layout, [a], MONDAY)).toEqual(layout);
  });

  it("leaves a place alone when its hours or the date are unknown", () => {
    const a = museum("A", 0);
    const b = museum("B", 1, hours(NOT_MONDAY));
    const layout = { days: [[stopOf(a)], [stopOf(b)]], unplanned: [] };
    expect(keepOpenStops(layout, [a, b], {})).toEqual(layout);
  });

  it("uses the time the stop would start, not only its day", () => {
    const early = museum("Early", 0, hours([1], 9, 12));
    const other = museum("Other", 1);
    const { days } = keepOpenStops(
      { days: [[stopOf(other), stopOf(early)]], unplanned: [] },
      [early, other],
      MONDAY,
    );
    expect(names(days[0])).toEqual(["Other"]);
  });
});

describe("shownStarts", () => {
  it("starts at nine, adds the visit and the walk, and holds a meal to its hour", () => {
    const first = stopOf(museum("A", 0));
    const lunch: PlannedStop = {
      ...stopOf(museum("B", 0)),
      category: "Restaurant",
      slot: "lunch",
    };
    const after = stopOf(museum("C", 5));
    expect(shownStarts([first, lunch, after])).toEqual([540, 720, 805]);
  });
});

describe("nearSaves", () => {
  const close = museum("Close", 1);
  const far = museum("Far", 60);
  it("keeps reviewed places by the saves once they can fill the days", () => {
    expect(nearSaves([far, close], [spot(0)], 1)).toEqual([close]);
    expect(nearSaves([far, close], [spot(0)], 2)).toEqual([close, far]);
    expect(nearSaves([far, close], [], 1)).toEqual([far, close]);
  });
});
