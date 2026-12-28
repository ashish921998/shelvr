import { describe, expect, it } from "vitest";

import { effectiveStatus, type MembershipStatus } from "./memberships";

function row(status?: MembershipStatus) {
  return {
    _id: "ks_spaceItems_abc" as never,
    _creationTime: 0,
    userId: "user-123",
    spaceId: "ks_spaces_s" as never,
    itemId: "ks_items_i" as never,
    status,
  };
}

describe("effectiveStatus", () => {
  it("returns each explicit status unchanged", () => {
    expect(effectiveStatus(row("suggested"))).toBe("suggested");
    expect(effectiveStatus(row("saved"))).toBe("saved");
    expect(effectiveStatus(row("dismissed"))).toBe("dismissed");
  });

  it("treats legacy status-less rows as saved", () => {
    expect(effectiveStatus(row(undefined))).toBe("saved");
  });
});
