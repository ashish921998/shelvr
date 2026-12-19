import { describe, expect, it } from "vitest";

import { ALTERNATIVES, alternativePath, HUB_PATH } from "@/lib/alternatives";
import { APP_LINK_ORIGIN } from "@/lib/appLinkOrigin";
import { LANDINGS } from "@/lib/localizedLanding";
import { PUBLIC_PATHS } from "@/lib/publicPaths";
import { SITE_ORIGIN } from "@/lib/siteMetadata";

import nextConfig from "../../next.config";

describe("legacy marketing URLs", () => {
  it("lists every page people should land on", () => {
    expect(PUBLIC_PATHS).toEqual(
      expect.arrayContaining([
        "/",
        ...LANDINGS.map(({ path }) => path),
        HUB_PATH,
        ...ALTERNATIVES.map(alternativePath),
        "/reel-place-finder",
        "/save-places-from-reels",
        "/save-tiktok-places-to-map",
        "/import-google-maps-list",
        "/save-youtube-shorts-places",
        "/save-instagram-collection-to-map",
        "/date-night-planner",
        "/trip-planner",
        "/support",
        "/privacy",
        "/terms",
        "/copyright",
      ]),
    );
    expect(new Set(PUBLIC_PATHS).size).toBe(PUBLIC_PATHS.length);
  });

  it("redirects every public page, and only those, one to one", async () => {
    const redirects = (await nextConfig.redirects?.()) ?? [];

    expect(redirects.map(({ source }) => source)).toEqual([...PUBLIC_PATHS]);
    for (const redirect of redirects) {
      expect(redirect.destination).toBe(
        new URL(redirect.source, SITE_ORIGIN).href,
      );
      expect(redirect.permanent).toBe(true);
    }
  });

  it.each([
    "/l/abc123",
    "/p/abc123",
    "/i/abc123",
    "/auth/callback",
    "/api/reel-places",
    "/oracle",
  ])("leaves %s on the old host alone", async (path) => {
    const redirects = (await nextConfig.redirects?.()) ?? [];
    const sources = redirects.map(({ source }) => source);

    expect(sources).not.toContain(path);
    expect(
      sources.some((source) => source !== "/" && path.startsWith(`${source}/`)),
    ).toBe(false);
  });

  it("matches the legacy hostname exactly", async () => {
    const redirects = (await nextConfig.redirects?.()) ?? [];
    expect(redirects.length).toBeGreaterThan(0);
    for (const { has } of redirects) {
      expect(has).toHaveLength(1);
      expect(has?.[0]?.type).toBe("host");
      const host = new RegExp(`^(?:${has?.[0]?.value})$`);
      expect(host.test(new URL(APP_LINK_ORIGIN).hostname)).toBe(true);
      expect(host.test(new URL(SITE_ORIGIN).hostname)).toBe(false);
      expect(host.test("shelvr-webXvercelYapp")).toBe(false);
      expect(host.test("shelvr-web.vercel.app.example")).toBe(false);
    }
  });
});
