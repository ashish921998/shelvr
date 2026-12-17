import { describe, expect, it } from "vitest";

import { inviteCodeFrom } from "./inviteCode";

describe("inviteCodeFrom", () => {
  it("shows a code the way the app reads it", () => {
    expect(inviteCodeFrom("ab2c-de3f")).toBe("AB2CDE3F");
  });

  it.each(["AB2CDE3", "AB2CDE30", "AB2CDEIF", "%3Cscript%3E", "%E0%A4%A"])(
    "shows no code for %j",
    (segment) => {
      expect(inviteCodeFrom(segment)).toBeNull();
    },
  );
});
