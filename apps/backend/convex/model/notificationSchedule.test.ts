import { describe, expect, it } from "vitest";
import {
  isValidTimezone,
  rebookedSchedule,
  localHour,
  nextLocalHourAt,
  nextWeeklyDigestAt,
  parseTimezoneInput,
  resolveTimezone,
  wallClockFormatter,
} from "./notificationSchedule";

describe("Sunday 09:00 schedule", () => {
  it.each([
    ["2026-03-01T14:00:00Z", "America/New_York", "2026-03-08T13:00:00Z"],
    ["2026-10-25T13:00:00Z", "America/New_York", "2026-11-01T14:00:00Z"],
    ["2026-09-05T23:00:00Z", "Asia/Kolkata", "2026-09-06T03:30:00Z"],
    ["2026-09-06T03:30:00Z", "Asia/Kolkata", "2026-09-13T03:30:00Z"],
    ["2026-09-05T22:00:00Z", "Pacific/Auckland", "2026-09-12T21:00:00Z"],
    ["2026-09-06T08:59:59Z", "UTC", "2026-09-06T09:00:00Z"],
  ])("%s in %s schedules %s", (now, zone, expected) => {
    expect(
      new Date(nextWeeklyDigestAt(Date.parse(now), zone)).toISOString(),
    ).toBe(new Date(expected).toISOString());
  });

  it("falls back to UTC for a stored zone Intl rejects instead of throwing", () => {
    const now = Date.parse("2026-09-06T08:59:59Z");
    const utc = nextWeeklyDigestAt(now, "UTC");
    expect(nextWeeklyDigestAt(now, "Mars/Olympus_Mons")).toBe(utc);
    expect(nextWeeklyDigestAt(now, "")).toBe(utc);
    expect(nextWeeklyDigestAt(now, "a".repeat(65))).toBe(utc);
    expect(nextWeeklyDigestAt(now, undefined)).toBe(utc);
  });
});

describe("daily local hour", () => {
  it.each([
    ["2026-09-25T10:00:00Z", "UTC", 18, "2026-09-25T18:00:00Z"],
    ["2026-09-25T18:00:00Z", "UTC", 18, "2026-09-26T18:00:00Z"],
    ["2026-09-25T13:00:00Z", "Asia/Kolkata", 18, "2026-09-26T12:30:00Z"],
    ["2026-03-07T23:30:00Z", "America/New_York", 18, "2026-03-08T22:00:00Z"],
  ])("%s in %s at %i:00 is %s", (now, zone, hour, expected) => {
    expect(
      new Date(nextLocalHourAt(Date.parse(now), zone, hour)).toISOString(),
    ).toBe(new Date(expected).toISOString());
  });

  it("reads the hour on the user's clock", () => {
    const instant = Date.parse("2026-09-25T13:45:00Z");
    expect(localHour(instant, wallClockFormatter("UTC"))).toBe(13);
    expect(localHour(instant, wallClockFormatter("Asia/Kolkata"))).toBe(19);
    expect(localHour(instant, wallClockFormatter("Mars/Olympus_Mons"))).toBe(
      13,
    );
  });

  it("reads each save's local hour across a daylight saving change", () => {
    const clock = wallClockFormatter("America/New_York");
    expect(localHour(Date.parse("2026-03-08T06:30:00Z"), clock)).toBe(1);
    expect(localHour(Date.parse("2026-03-08T07:30:00Z"), clock)).toBe(3);
  });
});

describe("timezone validation", () => {
  it.each(["UTC", "America/New_York", "Asia/Kolkata", "Etc/GMT+5"])(
    "accepts %s",
    (zone) => {
      expect(isValidTimezone(zone)).toBe(true);
      expect(parseTimezoneInput(zone)).toBe(zone);
      expect(resolveTimezone(zone)).toBe(zone);
    },
  );

  it.each(["", " ", "Mars/Olympus_Mons", "GMT+25:00", "a".repeat(65)])(
    "rejects %j at the boundary and resolves it to UTC when stored",
    (zone) => {
      expect(isValidTimezone(zone)).toBe(false);
      expect(() => parseTimezoneInput(zone)).toThrow("Invalid timezone");
      expect(resolveTimezone(zone)).toBe("UTC");
    },
  );

  it("passes through an absent zone and trims a present one", () => {
    expect(parseTimezoneInput(undefined)).toBeUndefined();
    expect(parseTimezoneInput("  Europe/Paris ")).toBe("Europe/Paris");
    expect(resolveTimezone(undefined)).toBe("UTC");
  });
});

describe("rebookedSchedule", () => {
  const now = Date.UTC(2026, 8, 29, 12);

  it("leaves an unchanged zone alone", () => {
    expect(
      rebookedSchedule({ timezone: "Asia/Kolkata" }, "Asia/Kolkata", now, 18),
    ).toBeUndefined();
  });

  it("rebooks the shelf and the reminder slot in the new zone", () => {
    expect(
      rebookedSchedule({ timezone: "UTC" }, "Asia/Kolkata", now, 18),
    ).toEqual({
      timezone: "Asia/Kolkata",
      nextDigestAt: nextWeeklyDigestAt(now, "Asia/Kolkata"),
      nextReminderAt: nextLocalHourAt(now, "Asia/Kolkata", 18),
    });
  });

  it("books no reminder slot when the caller passes no hour", () => {
    expect(
      rebookedSchedule({ timezone: "UTC" }, "Asia/Kolkata", now, null),
    ).toEqual({
      timezone: "Asia/Kolkata",
      nextDigestAt: nextWeeklyDigestAt(now, "Asia/Kolkata"),
    });
  });
});
