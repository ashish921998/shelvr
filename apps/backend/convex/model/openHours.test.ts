import { describe, expect, it } from "vitest";
import { type OpenHours, openDuring } from "./openHours";

const at = (hour: number, minute = 0) => hour * 60 + minute;
const MONDAY = "2027-01-11";
const TUESDAY = "2027-01-12";
const bar: OpenHours = {
  weekly: [{ day: 1, ranges: [{ opens: at(18), closes: at(26) }] }],
  exceptions: [{ date: "2027-01-18", ranges: [] }],
};

describe("openDuring", () => {
  it("knows nothing about a place without hours", () => {
    expect(openDuring(undefined, MONDAY, at(19), 60)).toBeNull();
  });

  it("needs the place open for the whole visit", () => {
    expect(openDuring(bar, MONDAY, at(18), 60)).toBe(true);
    expect(openDuring(bar, MONDAY, at(17, 30), 60)).toBe(false);
    expect(openDuring(bar, MONDAY, at(25, 30), 60)).toBe(false);
  });

  it("reads hours that run past midnight from both sides of it", () => {
    expect(openDuring(bar, MONDAY, at(23, 30), 60)).toBe(true);
    expect(openDuring(bar, MONDAY, at(25), 60)).toBe(true);
    expect(openDuring(bar, TUESDAY, at(1), 60)).toBe(true);
    expect(openDuring(bar, TUESDAY, at(19), 60)).toBe(false);
  });

  it("lets a dated exception win over the usual week", () => {
    expect(openDuring(bar, "2027-01-18", at(19), 60)).toBe(false);
    expect(openDuring(bar, "2027-01-25", at(19), 60)).toBe(true);
  });

  it("knows nothing about a usual week it was not given", () => {
    const only: OpenHours = { weekly: [], exceptions: bar.exceptions };
    expect(openDuring(only, MONDAY, at(19), 60)).toBeNull();
    expect(openDuring(only, undefined, at(19), 60)).toBeNull();
    expect(openDuring(only, "2027-01-18", at(19), 60)).toBe(false);
  });

  it("joins ranges that touch and not ones with a gap", () => {
    const split = (gap: number): OpenHours => ({
      weekly: [
        {
          day: 1,
          ranges: [
            { opens: at(12), closes: at(15) },
            { opens: at(15) + gap, closes: at(18) },
          ],
        },
      ],
    });
    expect(openDuring(split(0), MONDAY, at(14, 30), 60)).toBe(true);
    expect(openDuring(split(30), MONDAY, at(14, 30), 60)).toBe(false);
  });

  it("claims open or closed without a date only when every weekday agrees", () => {
    expect(openDuring(bar, undefined, at(19), 60)).toBeNull();
    expect(openDuring(bar, undefined, at(10), 60)).toBe(false);
    const daily: OpenHours = {
      weekly: [1, 2, 3, 4, 5, 6, 7].map((day) => ({
        day,
        ranges: [{ opens: at(9), closes: at(20) }],
      })),
    };
    expect(openDuring(daily, undefined, at(19), 60)).toBe(true);
  });
});
