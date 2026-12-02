import { describe, expect, it } from "vitest";

import { ALTERNATIVES, alternativePath, HUB_PATH } from "@/lib/alternatives";
import { APP_LINK_ORIGIN } from "@/lib/appLinkOrigin";
import { LANDINGS } from "@/lib/localizedLanding";
import { SITE_ORIGIN } from "@/lib/siteMetadata";

import nextConfig from "../../next.config";
import sitemap from "./sitemap";

describe("legacy marketing URLs", () => {
  it("redirects every page in the sitemap one to one", async () => {
    const published = sitemap().map(({ url }) => new URL(url).pathname);
    const redirects = (await nextConfig.redirects?.()) ?? [];

    expect(published).toEqual(
      expect.arrayContaining([
        "/",
        ...LANDINGS.map(({ path }) => path),
        HUB_PATH,
        ...ALTERNATIVES.map(alternativePath),
        "/support",
        "/privacy",
        "/terms",
        "/copyright",
      ]),
    );
    expect(redirects.map(({ source }) => source).sort()).toEqual(
      [...published].sort(),
    );
    for (const redirect of redirects) {
      expect(redirect.destination).toBe(
        new URL(redirect.source, SITE_ORIGIN).href,
      );
      expect(redirect.permanent).toBe(true);
    }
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
