import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadSharePreview } from "./sharePreview";

const originalEnv = { ...process.env };

beforeEach(() => {
  process.env = { ...originalEnv };
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  process.env = { ...originalEnv };
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("fetchSharePreview", () => {
  it("returns undefined when Convex isn't configured", async () => {
    delete process.env.CONVEX_SITE_URL;
    delete process.env.CONVEX_URL;

    expect((await loadSharePreview("abc")).preview).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("derives the .convex.site host from CONVEX_URL and fetches the share link", async () => {
    delete process.env.CONVEX_SITE_URL;
    process.env.CONVEX_URL = "https://deployment.convex.cloud";
    const preview = { type: "link", title: "A save" };
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify(preview), { status: 200 }),
    );

    const { preview: result } = await loadSharePreview("abc123");

    expect(fetch).toHaveBeenCalledWith(
      "https://deployment.convex.site/share/links/abc123",
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(result).toEqual(preview);
  });

  it("returns undefined on a non-ok response or a network failure", async () => {
    process.env.CONVEX_SITE_URL = "https://deployment.convex.site";
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect((await loadSharePreview("missing")).preview).toBeUndefined();
    expect(error).not.toHaveBeenCalled();

    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 500 }));
    expect((await loadSharePreview("abc")).preview).toBeUndefined();
    vi.mocked(fetch).mockRejectedValueOnce(new Error("network down"));
    expect((await loadSharePreview("abc")).preview).toBeUndefined();
    expect(error).toHaveBeenCalledTimes(2);
  });
});

describe("loadSharePreview", () => {
  it("tells a dead link apart from an outage", async () => {
    process.env.CONVEX_SITE_URL = "https://deployment.convex.site";
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ type: "note", title: "A" }), {
        status: 200,
      }),
    );
    expect((await loadSharePreview("abc")).outcome).toBe("found");

    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect(await loadSharePreview("gone")).toEqual({ outcome: "missing" });

    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }));
    expect(await loadSharePreview("abc")).toEqual({ outcome: "unavailable" });

    vi.mocked(fetch).mockRejectedValueOnce(new Error("network down"));
    expect(await loadSharePreview("abc")).toEqual({ outcome: "unavailable" });
  });

  it("reports unavailable when Convex isn't configured", async () => {
    delete process.env.CONVEX_SITE_URL;
    delete process.env.CONVEX_URL;
    expect(await loadSharePreview("abc")).toEqual({ outcome: "unavailable" });
  });
});
