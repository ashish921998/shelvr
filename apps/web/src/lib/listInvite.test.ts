import { describe, expect, it, vi } from "vitest";

import { publicLinkLoaderChecks } from "@/test/publicLinkLoader";

import { inviteHeading, inviteSummary, loadListInvite } from "./listInvite";

const mocks = vi.hoisted(() => ({ serverLog: vi.fn() }));
vi.mock("@/lib/serverLog", () => ({ serverLog: mocks.serverLog }));

const invite = {
  inviterName: "Ashish",
  name: "Goa weekend",
  placeCount: 3,
  cities: ["Goa", "Panaji"],
  placeNames: ["Thalassa", "Gunpowder"],
};

describe("loadListInvite", () => {
  const checks = publicLinkLoaderChecks(loadListInvite, mocks.serverLog);

  it("is unavailable without a Convex deployment", checks.withoutDeployment);

  it("fetches the invite uncached", async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify(invite), { status: 200 }),
    );
    expect(await loadListInvite("a/b")).toEqual({ outcome: "found", invite });
    expect(fetch).toHaveBeenCalledWith(
      "https://deployment.convex.site/list/invites/a%2Fb",
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("tells a dead link from an outage", checks.missingVersusOutage);
});

describe("invite copy", () => {
  it("names the inviter, or says someone", () => {
    expect(inviteHeading(invite)).toBe("Ashish wants to save places with you");
    expect(inviteHeading({ ...invite, inviterName: undefined })).toBe(
      "Someone wants to save places with you",
    );
  });

  it("summarises the count and cities", () => {
    expect(inviteSummary(invite)).toBe("3 places · Goa, Panaji");
    expect(inviteSummary({ ...invite, placeCount: 1, cities: [] })).toBe(
      "1 place",
    );
  });
});
