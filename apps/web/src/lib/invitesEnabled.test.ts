import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { invitesEnabled } from "./invitesEnabled";

const mocks = vi.hoisted(() => ({ serverLog: vi.fn() }));
vi.mock("@/lib/serverLog", () => ({ serverLog: mocks.serverLog }));

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
  vi.stubEnv("CONVEX_SITE_URL", "https://deployment.convex.site");
  mocks.serverLog.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("invitesEnabled", () => {
  it("reads the switch from Convex and caches it for a minute", async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ enabled: true }));
    expect(await invitesEnabled()).toBe(true);
    expect(fetch).toHaveBeenCalledWith(
      "https://deployment.convex.site/invites/enabled",
      expect.objectContaining({ next: { revalidate: 60 } }),
    );
  });

  it("gives up on Convex after five seconds", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    vi.mocked(fetch).mockRejectedValue(
      new DOMException("timed out", "TimeoutError"),
    );
    expect(await invitesEnabled()).toBe(false);
    expect(timeout).toHaveBeenCalledWith(5_000);
    expect(fetch).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ signal: timeout.mock.results[0]?.value }),
    );
  });

  it("is off when Convex says so", async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ enabled: false }));
    expect(await invitesEnabled()).toBe(false);
  });

  it("is off without a Convex deployment", async () => {
    vi.stubEnv("CONVEX_SITE_URL", "");
    vi.stubEnv("CONVEX_URL", "");
    expect(await invitesEnabled()).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("is off when Convex fails or cannot be reached", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 500 }));
    expect(await invitesEnabled()).toBe(false);
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError("offline"));
    expect(await invitesEnabled()).toBe(false);
    vi.mocked(fetch).mockResolvedValueOnce(new Response("not json"));
    expect(await invitesEnabled()).toBe(false);
    expect(mocks.serverLog).toHaveBeenCalledTimes(3);
  });
});
