import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  isValidTimezone,
  localHour,
  localHourOnDayAt,
  nextLocalHourAt,
  nextWeeklyDigestAt,
  parseTimezoneInput,
  resolveTimezone,
  wallClockFormatter,
} from "./notificationSchedule";

const DAY_MS = 24 * 60 * 60 * 1000;

const ZONES = [
  "UTC",
  "Asia/Kolkata",
  "Asia/Kathmandu",
  "America/New_York",
  "America/Los_Angeles",
  "America/Sao_Paulo",
  "Europe/London",
  "Europe/Berlin",
  "Australia/Adelaide",
  "Australia/Lord_Howe",
  "Pacific/Auckland",
  "Pacific/Chatham",
  "Pacific/Kiritimati",
  "Pacific/Pago_Pago",
];

const zone = fc.constantFrom(...ZONES);
const DST_CHANGES_2026 = [
  "2026-03-08",
  "2026-03-29",
  "2026-04-05",
  "2026-10-04",
  "2026-10-25",
  "2026-11-01",
].map((day) => Date.parse(`${day}T12:00:00Z`));
const instant = fc.oneof(
  fc.integer({ min: 1_704_067_200_000, max: 1_924_992_000_000 }),
  fc
    .tuple(
      fc.constantFrom(...DST_CHANGES_2026),
      fc.integer({ min: 0, max: 8 * DAY_MS }),
    )
    .map(([change, before]) => change - before),
);

const weekday = (at: number, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short" }).format(at);

describe("weekly shelf schedule", () => {
  it("is always in the future, within a week, at 9:00 on a Sunday local time", () => {
    fc.assert(
      fc.property(instant, zone, (now, tz) => {
        const at = nextWeeklyDigestAt(now, tz);
        expect(at).toBeGreaterThan(now);
        expect(at - now).toBeLessThanOrEqual(7 * DAY_MS + 2 * 60 * 60 * 1000);
        expect(localHour(at, wallClockFormatter(tz))).toBe(9);
        expect(weekday(at, tz)).toBe("Sun");
      }),
    );
  });
});

describe("daily reminder slot", () => {
  it("is always the next daytime hour asked for, never in the past", () => {
    fc.assert(
      fc.property(
        instant,
        zone,
        fc.integer({ min: 10, max: 19 }),
        (now, tz, hour) => {
          const at = nextLocalHourAt(now, tz, hour);
          expect(at).toBeGreaterThan(now);
          expect(at - now).toBeLessThanOrEqual(DAY_MS + 2 * 60 * 60 * 1000);
          expect(localHour(at, wallClockFormatter(tz))).toBe(hour);
        },
      ),
    );
  });
});

describe("a time zone a client sent", () => {
  const anyZone = fc.oneof(
    fc.string({ maxLength: 80 }),
    zone,
    zone.map((tz) => ` ${tz.toLowerCase()} `),
    fc.constantFrom("", "Mars/Olympus", "+05:30", "Etc/GMT+99", "x".repeat(65)),
  );

  it("is refused on the way in or stored as a zone Intl accepts", () => {
    fc.assert(
      fc.property(anyZone, (tz) => {
        let stored: string | undefined;
        try {
          stored = parseTimezoneInput(tz);
        } catch {
          return;
        }
        expect(stored !== undefined && isValidTimezone(stored)).toBe(true);
      }),
    );
  });

  it("never makes scheduling throw, even when it is garbage (pr21b)", () => {
    fc.assert(
      fc.property(
        instant,
        anyZone,
        fc.integer({ min: 0, max: 23 }),
        (now, tz, hour) => {
          expect(isValidTimezone(resolveTimezone(tz))).toBe(true);
          expect(nextWeeklyDigestAt(now, tz)).toBeGreaterThan(now);
          expect(nextLocalHourAt(now, tz, hour)).toBeGreaterThan(now);
          expect(localHour(now, wallClockFormatter(tz))).toBeGreaterThanOrEqual(
            0,
          );
          expect(
            Number.isFinite(localHourOnDayAt("2026-03-08", 1, hour, tz)),
          ).toBe(true);
        },
      ),
    );
  });
});
