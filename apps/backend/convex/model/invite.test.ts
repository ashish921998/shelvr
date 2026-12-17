import { describe, expect, it } from "vitest";
import { newInviteCode, normalizeInviteCode, rewardCoverUntil } from "./invite";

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
