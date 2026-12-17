import { describe, expect, it } from "vitest";
import {
  afterGrant,
  newInviteCode,
  normalizeInviteCode,
  rewardCoverUntil,
} from "./invite";

const DAY = 86_400_000;

describe("normalizeInviteCode", () => {
  it.each([
    ["ab2c-de3f", "AB2CDE3F"],
    [" AB2C DE3F ", "AB2CDE3F"],
    ["https://shelvr.app/invite/AB2CDE3F", "AB2CDE3F"],
    ["https://shelvr.app/invite/ab2cde3f/", "AB2CDE3F"],
  ])("reads %j as %s", (input, code) => {
    expect(normalizeInviteCode(input)).toBe(code);
  });

  it.each([
    "",
    "AB2CDE3",
    "AB2CDE3FG",
    "AB2CDE30",
    "AB2CDEOF",
    "AB2CDE1F",
    "AB2CDEIF",
  ])("refuses %j", (input) => {
    expect(normalizeInviteCode(input)).toBeNull();
  });

  it("reads back every code it makes", () => {
    for (let i = 0; i < 50; i++) {
      const code = newInviteCode();
      expect(normalizeInviteCode(code)).toBe(code);
    }
  });
});

describe("rewardCoverUntil", () => {
  it("gives a month from now when Pro has ended", () => {
    expect(rewardCoverUntil(1_000, 0)).toBe(1_000 + 30 * DAY);
  });

  it("adds the month after Pro that is still running", () => {
    expect(rewardCoverUntil(1_000, 5 * DAY)).toBe(35 * DAY);
  });
});

describe("afterGrant", () => {
  const now = 1_000_000;
  const HOUR = 3_600_000;

  it("settles a grant RevenueCat took or refused", () => {
    expect(afterGrant({ kind: "rewarded" }, 2, now)).toEqual({
      kind: "settle",
      status: "rewarded",
    });
    expect(afterGrant({ kind: "refused" }, 0, now)).toEqual({
      kind: "settle",
      status: "failed",
    });
  });

  it("waits until an hour after a renewing plan ends, a week at most", () => {
    expect(afterGrant({ kind: "wait", renewsAt: now + DAY }, 3, now)).toEqual({
      kind: "schedule",
      at: now + DAY + HOUR,
      attempt: 0,
      stalled: false,
    });
    expect(
      afterGrant({ kind: "wait", renewsAt: now + 30 * DAY }, 0, now),
    ).toMatchObject({ at: now + 7 * DAY });
  });

  it.each([
    [0, 60_000, false],
    [1, 10 * 60_000, false],
    [2, HOUR, false],
    [3, 6 * HOUR, false],
    [4, DAY, true],
    [9, DAY, true],
  ])(
    "retries attempt %i after %i ms (stalled: %s)",
    (attempt, delay, stalled) => {
      expect(afterGrant({ kind: "retry" }, attempt, now)).toEqual({
        kind: "schedule",
        at: now + delay,
        attempt: attempt + 1,
        stalled,
      });
    },
  );
});
