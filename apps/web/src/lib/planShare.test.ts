import { describe, expect, it, vi } from "vitest";

import { publicLinkLoaderChecks } from "@/test/publicLinkLoader";

import { loadPlanShare, planTitle } from "./planShare";

const mocks = vi.hoisted(() => ({ serverLog: vi.fn() }));
vi.mock("@/lib/serverLog", () => ({ serverLog: mocks.serverLog }));

const share = {
  senderName: "Ashish",
  city: "Goa",
  expiresAt: 1,
  places: [{ key: "p0", name: "Thalassa", why: "Sunset dinner" }],
};

describe("loadPlanShare", () => {
  const checks = publicLinkLoaderChecks(loadPlanShare, mocks.serverLog);

  it("is unavailable without a Convex deployment", checks.withoutDeployment);

  it("fetches the share uncached", async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify(share), { status: 200 }),
    );
    expect(await loadPlanShare("a/b")).toEqual({ outcome: "found", share });
    expect(fetch).toHaveBeenCalledWith(
      "https://deployment.convex.site/plan/shares/a%2Fb",
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("tells a closed link from an outage", checks.missingVersusOutage);
});

describe("planTitle", () => {
  it("names the sender and the city when it has them", () => {
    expect(planTitle(share)).toBe("Ashish’s shortlist for Goa");
    expect(planTitle({ ...share, senderName: undefined })).toBe(
      "A shortlist for Goa",
    );
    expect(planTitle({ ...share, city: undefined })).toBe("Ashish’s shortlist");
    expect(planTitle(undefined)).toBe("A shortlist");
  });
});
