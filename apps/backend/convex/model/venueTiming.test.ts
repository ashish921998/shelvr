import { describe, expect, it } from "vitest";

import {
  CHECKED_AT,
  daily,
  LISBON_ZONE,
  placeId,
  venue,
} from "./catalogRanking.test.helpers";
import { visitLength, visitWindow } from "./venueTiming";

const MINUTE = 60_000;
const at = (iso: string) => Date.parse(iso);
const withHours = (
  hours: ReturnType<typeof daily>,
  place: Parameters<typeof venue>[1] = {},
) => venue("v", { ...place, details: { hours } });
const visit = (
  candidate: ReturnType<typeof venue>,
  from: string,
  minutes = 60,
  until?: string,
) =>
  visitWindow(candidate, {
    fromMs: at(from),
    minutes,
    ...(until ? { untilMs: at(until) } : {}),
  });

describe("visitWindow", () => {
  it("needs the whole visit to fit before closing", () => {
    const dinner = withHours(daily(19 * 60, 22 * 60));
    expect(visit(dinner, "2026-12-14T21:00Z")).toEqual({
      hours: "open",
      startAtMs: at("2026-12-14T21:00Z"),
      endAtMs: at("2026-12-14T22:00Z"),
    });
    expect(visit(dinner, "2026-12-14T21:01Z").hours).toBe("closed");
    expect(visit(dinner, "2026-12-14T18:59Z").hours).toBe("closed");
  });

  it("finds the first start inside a window, also on a later day", () => {
    const mondays = withHours({
      weekly: [{ day: 1, ranges: [{ opens: 600, closes: 720 }] }],
    });
    expect(
      visit(mondays, "2026-12-15T12:00Z", 60, "2026-12-22T00:00Z"),
    ).toEqual({
      hours: "open",
      startAtMs: at("2026-12-21T10:00Z"),
      endAtMs: at("2026-12-21T11:00Z"),
    });
    expect(
      visit(mondays, "2026-12-15T12:00Z", 60, "2026-12-20T23:00Z").hours,
    ).toBe("closed");
    expect(
      visit(mondays, "2026-12-15T12:00Z", 121, "2026-12-22T00:00Z").hours,
    ).toBe("closed");
  });

  it("carries a night past midnight, and not into a day that never opened", () => {
    const friday = withHours({
      weekly: [{ day: 5, ranges: [{ opens: 1320, closes: 1560 }] }],
    });
    expect(visit(friday, "2026-12-19T00:30Z").hours).toBe("open");
    expect(visit(friday, "2026-12-19T01:30Z").hours).toBe("closed");
    expect(visit(friday, "2026-12-18T00:30Z").hours).toBe("closed");
  });

  it("wraps Sunday night into Monday", () => {
    const sunday = withHours({
      weekly: [{ day: 7, ranges: [{ opens: 1320, closes: 1560 }] }],
    });
    expect(visit(sunday, "2026-12-21T00:30Z").hours).toBe("open");
  });

  it("stays open through midnight when every day is a full day", () => {
    const always = withHours(daily(0, 1440));
    expect(visit(always, "2026-12-14T23:30Z", 90).hours).toBe("open");
    const beirut = withHours(daily(0, 1440), {
      place: { timezone: "Asia/Beirut" },
    });
    expect(visit(beirut, "2027-03-27T21:30Z", 90).hours).toBe("open");
  });

  it("lets a dated exception replace the usual hours", () => {
    const usual = daily(1320, 1560);
    const holidays = withHours({
      ...usual,
      exceptions: [
        { date: "2026-12-25", ranges: [] },
        { date: "2026-12-31", ranges: [{ opens: 1080, closes: 1200 }] },
      ],
    });
    expect(visit(holidays, "2026-12-24T22:30Z").hours).toBe("open");
    expect(visit(holidays, "2026-12-25T00:30Z").hours).toBe("open");
    expect(visit(holidays, "2026-12-25T22:30Z").hours).toBe("closed");
    expect(visit(holidays, "2026-12-26T00:30Z").hours).toBe("closed");
    expect(visit(holidays, "2026-12-31T18:30Z").hours).toBe("open");
    expect(visit(holidays, "2026-12-31T22:30Z").hours).toBe("closed");
  });

  it("knows only the listed dates when there is no usual week", () => {
    const only = withHours({
      weekly: [],
      exceptions: [
        { date: "2026-12-24", ranges: [{ opens: 600, closes: 900 }] },
        { date: "2026-12-25", ranges: [] },
      ],
    });
    expect(visit(only, "2026-12-24T10:00Z").hours).toBe("open");
    expect(visit(only, "2026-12-25T10:00Z").hours).toBe("closed");
    expect(visit(only, "2026-12-26T10:00Z").hours).toBe("unknown");
  });

  it("says unknown when an unlisted day next door could decide the visit", () => {
    const listed = (
      date: string,
      ranges: { opens: number; closes: number }[],
    ) => withHours({ weekly: [], exceptions: [{ date, ranges }] });
    const lateEve = listed("2026-12-24", [{ opens: 1320, closes: 1440 }]);
    expect(visit(lateEve, "2026-12-24T23:30Z").hours).toBe("unknown");
    expect(visit(lateEve, "2026-12-24T18:00Z").hours).toBe("closed");
    const holiday = listed("2026-12-25", []);
    expect(visit(holiday, "2026-12-25T00:30Z").hours).toBe("unknown");
    expect(visit(holiday, "2026-12-25T20:00Z").hours).toBe("closed");
  });

  it("opens at the first of two readings on a night the clock repeats", () => {
    const early = withHours(daily(90, 240), {
      place: { timezone: "America/New_York" },
    });
    expect(visit(early, "2027-11-07T05:30Z", 30).hours).toBe("open");
    expect(visit(early, "2027-11-07T05:29Z", 30).hours).toBe("closed");
  });

  it("measures a visit in real time on the nights the clock changes", () => {
    const night = withHours(daily(1320, 1620));
    expect(visit(night, "2027-03-28T00:30Z", 90).hours).toBe("open");
    expect(visit(night, "2027-03-28T00:30Z", 91).hours).toBe("closed");
    expect(visit(night, "2027-10-30T23:30Z", 210).hours).toBe("open");
    expect(visit(night, "2027-10-30T23:30Z", 211).hours).toBe("closed");
  });

  it("takes the shorter reading of a closing time the clock repeats or skips", () => {
    const night = withHours(daily(1320, 1530));
    expect(visit(night, "2027-10-30T23:30Z", 60).hours).toBe("open");
    expect(visit(night, "2027-10-30T23:30Z", 61).hours).toBe("closed");
    expect(visit(night, "2027-03-27T23:30Z", 90).hours).toBe("open");
    expect(visit(night, "2027-03-27T23:30Z", 91).hours).toBe("closed");
  });

  it.each(["Asia/Beirut", "Africa/Cairo", "America/Santiago"])(
    "keeps a midnight closing on the night %s skips midnight",
    (timezone) => {
      const bar = withHours(daily(1080, 1440), { place: { timezone } });
      const from = {
        "Asia/Beirut": "2027-03-27T20:00Z",
        "Africa/Cairo": "2027-04-29T20:00Z",
        "America/Santiago": "2027-09-05T02:00Z",
      }[timezone]!;
      expect(visit(bar, from, 120).hours).toBe("open");
      expect(visit(bar, from, 121).hours).toBe("closed");
    },
  );

  it("reads hours in the venue's zone, then the one supplied, never a guess", () => {
    const lunch = daily(720, 840);
    const request = {
      fromMs: at("2026-12-14T17:00Z"),
      minutes: 60,
      timezone: LISBON_ZONE,
    };
    const inZone = (timezone: string | undefined) =>
      withHours(lunch, { place: { timezone } });
    expect(visitWindow(inZone("America/New_York"), request).hours).toBe("open");
    expect(visitWindow(inZone(undefined), request).hours).toBe("closed");
    expect(visitWindow(inZone("Not/AZone"), request).hours).toBe("closed");
    expect(
      visitWindow(inZone(undefined), { ...request, timezone: undefined }).hours,
    ).toBe("unknown");
  });

  it("answers unknown, not open or closed, when the hours cannot be trusted", () => {
    const hours = daily(0, 1440);
    const from = "2026-12-14T12:00Z";
    expect(visit(venue("v"), from).hours).toBe("unknown");
    expect(visit(venue("v", { details: {} }), from).hours).toBe("unknown");
    expect(visit(withHours(daily(900, 600)), from).hours).toBe("unknown");
    expect(
      visit(venue("v", { details: { hours, placeId: placeId("other") } }), from)
        .hours,
    ).toBe("unknown");
    expect(
      visit(
        venue("v", {
          details: { hours, updatedAt: at(from) - 366 * 1440 * MINUTE },
        }),
        from,
      ).hours,
    ).toBe("unknown");
  });

  it("answers unknown for a request it cannot place in time", () => {
    const always = withHours(daily(0, 1440));
    const fromMs = at("2026-12-14T12:00Z");
    for (const request of [
      { fromMs: Number.NaN },
      { fromMs: Number.POSITIVE_INFINITY },
      { fromMs: 8.64e15 },
      { fromMs, untilMs: fromMs - 1 },
      { fromMs, untilMs: fromMs + 17 * 1440 * MINUTE },
      { fromMs, minutes: 0 },
      { fromMs, minutes: Number.NaN },
      { fromMs, minutes: 1441 },
    ])
      expect(visitWindow(always, request).hours).toBe("unknown");
  });
});

describe("visitLength", () => {
  it("uses the stated visit, and says when the length is only the usual one", () => {
    expect(
      visitLength(
        venue("v", { details: { visitMinutes: { min: 60, max: 90 } } }),
      ),
    ).toEqual({ minutes: 75, known: true });
    expect(visitLength(venue("v"))).toEqual({ minutes: 90, known: false });
    expect(
      visitLength(
        venue("v", { details: { visitMinutes: { min: 90, max: 6 } } }),
      ),
    ).toEqual({ minutes: 90, known: false });
    expect(
      visitLength(venue("v", { place: { kind: undefined, type: undefined } })),
    ).toEqual({ minutes: 60, known: false });
  });

  it("sets the visit's length when the caller gives none", () => {
    const candidate = venue("v", {
      details: { hours: daily(600, 720), visitMinutes: { min: 100, max: 140 } },
    });
    const opening = at("2026-12-14T10:00Z");
    expect(visitWindow(candidate, { fromMs: opening })).toEqual({
      hours: "open",
      startAtMs: opening,
      endAtMs: at("2026-12-14T12:00Z"),
    });
    expect(CHECKED_AT).toBeLessThan(opening);
    expect(visitWindow(candidate, { fromMs: opening + MINUTE }).hours).toBe(
      "closed",
    );
  });
});
