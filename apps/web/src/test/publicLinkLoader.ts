import { afterEach, beforeEach, expect, type Mock, vi } from "vitest";

export function setupPublicLinkRequests(serverLog: Mock) {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
    vi.stubEnv("CONVEX_SITE_URL", "https://deployment.convex.site");
    serverLog.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
}

export function publicLinkLoaderChecks(
  load: (token: string) => Promise<unknown>,
  serverLog: Mock,
) {
  setupPublicLinkRequests(serverLog);

  async function withoutDeployment() {
    vi.stubEnv("CONVEX_SITE_URL", "");
    vi.stubEnv("CONVEX_URL", "");
    expect(await load("abc")).toEqual({ outcome: "unavailable" });
    expect(fetch).not.toHaveBeenCalled();
  }

  async function missingVersusOutage() {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect(await load("gone")).toEqual({ outcome: "missing" });
    expect(serverLog).not.toHaveBeenCalled();

    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 500 }));
    expect(await load("x")).toEqual({ outcome: "unavailable" });
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError("offline"));
    expect(await load("x")).toEqual({ outcome: "unavailable" });
    expect(serverLog).toHaveBeenCalledTimes(2);
  }

  return { withoutDeployment, missingVersusOutage };
}
