// @vitest-environment jsdom

import { readdirSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { captureWebAnalyticsEvent, captureWebException } from "./analytics";
import { pageViewProperties } from "./pageView";
import { maskTokenPath } from "./tokenPath";

const fetchMock = vi.fn();
const sent = () => JSON.parse(String(fetchMock.mock.calls[0][1].body));

const APP = join(dirname(fileURLToPath(import.meta.url)), "../app");

const SECRET_SEGMENTS = new Set(["[token]", "[code]"]);

function tokenRoutes(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) =>
      SECRET_SEGMENTS.has(entry.name)
        ? [
            relative(APP, dir)
              .split(sep)
              .filter((segment) => !/^\(.+\)$/.test(segment))
              .join("/"),
          ]
        : tokenRoutes(join(dir, entry.name)),
    );
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "test-token");
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", "https://us.i.posthog.com/");
  window.localStorage.clear();
  window.localStorage.setItem("shelvr_web_distinct_id", "browser-123");
  document.documentElement.removeAttribute("data-cta");
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  window.history.replaceState({}, "", "/");
});

describe("web analytics", () => {
  it("sends events with a stable browser identifier", () => {
    captureWebAnalyticsEvent("app_store_clicked", { source: "hero" });

    expect(fetchMock).toHaveBeenCalledWith(
      "https://us.i.posthog.com/capture/",
      expect.objectContaining({
        method: "POST",
        keepalive: true,
      }),
    );
    expect(sent()).toMatchObject({
      api_key: "test-token",
      event: "app_store_clicked",
      properties: {
        distinct_id: "browser-123",
        source: "hero",
      },
    });
  });

  it("sends the page path and the browser's user agent with every event", () => {
    window.history.replaceState({}, "", "/save-tiktok-places-to-map");

    captureWebAnalyticsEvent("app_store_clicked", {
      source: "hero",
      $raw_user_agent: "spoofed",
      $pathname: "/spoofed",
    });

    expect(sent().properties).toMatchObject({
      $pathname: "/save-tiktok-places-to-map",
      $raw_user_agent: window.navigator.userAgent,
    });
    expect(window.navigator.userAgent).not.toBe("");
  });

  it("sends the browser's button variant with every event", () => {
    window.localStorage.setItem("shelvr_cta_variant", "emoji");

    captureWebAnalyticsEvent("app_store_clicked", { source: "hero" });

    expect(sent().properties).toMatchObject({
      distinct_id: "browser-123",
      source: "hero",
      cta_variant: "emoji",
    });
  });

  it("sends no button variant when the browser has none", () => {
    captureWebAnalyticsEvent("app_store_clicked", { source: "hero" });

    expect(sent().properties).not.toHaveProperty("cta_variant");
  });

  it("sanitizes email addresses and URLs in exception events", () => {
    captureWebException(
      new Error(
        "Could not send person@example.com to https://example.com/path",
      ),
      { boundary: "route" },
    );

    const payload = sent();
    expect(payload.properties).toMatchObject({
      $exception_type: "Error",
      boundary: "route",
    });
    expect(payload.properties.$exception_list[0].value).toBe(
      "Could not send [email] to [url]",
    );
  });

  it("does nothing when analytics is not configured", () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "");

    captureWebAnalyticsEvent("page_viewed");

    expect(fetchMock).not.toHaveBeenCalled();
  });

  describe("pages with a token in the path", () => {
    const routes = tokenRoutes(APP);
    const token = "route-secret-4821";

    it("finds the site's [token] pages", () => {
      expect(routes.length).toBeGreaterThan(0);
    });

    it.each(routes)(
      "keeps a /%s/[token] page's token out of page views and events",
      (route) => {
        window.history.replaceState({}, "", `/${route}/${token}`);

        expect(pageViewProperties(window.location, "")).toMatchObject({
          $current_url: `${window.location.origin}/${route}/[token]`,
          $pathname: `/${route}/[token]`,
        });

        captureWebAnalyticsEvent("app_store_clicked", { source: "share" });
        expect(sent().properties).toMatchObject({
          $current_url: `${window.location.origin}/${route}/[token]`,
          $pathname: `/${route}/[token]`,
        });
        expect(String(fetchMock.mock.calls[0][1].body)).not.toContain(token);
      },
    );

    it("masks the whole path under a token route and nothing else", () => {
      expect(maskTokenPath(`/l/${token}/more`)).toBe("/l/[token]");
      expect(maskTokenPath(`/lists/${token}`)).toBe(`/lists/${token}`);
      expect(maskTokenPath("/privacy")).toBe("/privacy");
    });
  });
});

it("redacts capability URLs even when event properties try to override them", () => {
  window.history.replaceState({}, "", "/i/private-capability?input=private");
  captureWebException(new Error("render failed"), {
    $current_url: "https://example.com/i/private-capability",
  });
  expect(sent().properties.$current_url).toBe(
    `${window.location.origin}/i/[token]`,
  );
});

it("redacts plan vote links too", () => {
  window.history.replaceState({}, "", "/p/private-plan");
  captureWebException(new Error("render failed"), {});
  expect(sent().properties.$current_url).toBe(
    `${window.location.origin}/p/[token]`,
  );
});

it.each(["l", "m"])(
  "redacts /%s/ list invite and map page links too",
  (prefix) => {
    window.history.replaceState({}, "", `/${prefix}/private-capability123`);
    captureWebAnalyticsEvent("map_page_viewed", {
      $current_url: `https://example.com/${prefix}/private-capability123`,
    });
    expect(sent().properties.$current_url).toBe(
      `${window.location.origin}/${prefix}/[token]`,
    );
    expect(fetchMock.mock.calls[0][1].body).not.toContain(
      "private-capability123",
    );
  },
);
