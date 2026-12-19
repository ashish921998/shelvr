// @vitest-environment jsdom

import { readdirSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { captureWebAnalyticsEvent, captureWebException } from "./analytics";
import { pageViewProperties } from "./pageView";
import { maskTokenPath } from "./tokenPath";

const fetchMock = vi.fn();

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

describe("web analytics", () => {
  beforeEach(() => {
    const storage = new Map<string, string>();
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: {
        clear: () => storage.clear(),
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
      } satisfies Pick<Storage, "clear" | "getItem" | "setItem">,
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "test-token");
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", "https://us.i.posthog.com/");
    window.localStorage.clear();
    window.localStorage.setItem("shelvr_web_distinct_id", "browser-123");
    document.documentElement.removeAttribute("data-cta");
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
  });

  it("sends events with a stable browser identifier", () => {
    captureWebAnalyticsEvent("app_store_clicked", { source: "hero" });

    expect(fetchMock).toHaveBeenCalledWith(
      "https://us.i.posthog.com/capture/",
      expect.objectContaining({
        method: "POST",
        keepalive: true,
      }),
    );
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({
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

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body)).properties).toMatchObject({
      $pathname: "/save-tiktok-places-to-map",
      $raw_user_agent: window.navigator.userAgent,
    });
    expect(window.navigator.userAgent).not.toBe("");
    window.history.replaceState({}, "", "/");
  });

  it("sends the browser's button variant with every event", () => {
    window.localStorage.setItem("shelvr_cta_variant", "emoji");

    captureWebAnalyticsEvent("app_store_clicked", { source: "hero" });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body)).properties).toMatchObject({
      distinct_id: "browser-123",
      source: "hero",
      cta_variant: "emoji",
    });
  });

  it("sends no button variant when the browser has none", () => {
    captureWebAnalyticsEvent("app_store_clicked", { source: "hero" });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body)).properties).not.toHaveProperty(
      "cta_variant",
    );
  });

  it("sanitizes email addresses and URLs in exception events", () => {
    captureWebException(
      new Error(
        "Could not send person@example.com to https://example.com/path",
      ),
      { boundary: "route" },
    );

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const payload = JSON.parse(String(init.body));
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

    afterEach(() => {
      window.history.replaceState({}, "", "/");
    });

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
        const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(JSON.parse(String(init.body)).properties).toMatchObject({
          $current_url: `${window.location.origin}/${route}/[token]`,
          $pathname: `/${route}/[token]`,
        });
        expect(String(init.body)).not.toContain(token);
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
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "test-token");
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", "https://example.com");
  window.history.replaceState({}, "", "/i/private-capability?input=private");
  const spy = vi.fn().mockResolvedValue(new Response());
  vi.stubGlobal("fetch", spy);
  captureWebException(new Error("render failed"), {
    $current_url: "https://example.com/i/private-capability",
  });
  const body = JSON.parse(spy.mock.calls[0][1].body);
  expect(body.properties.$current_url).toBe(
    `${window.location.origin}/i/[token]`,
  );
  window.history.replaceState({}, "", "/");
});

it("redacts plan vote links too", () => {
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "test-token");
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", "https://example.com");
  window.history.replaceState({}, "", "/p/private-plan");
  const spy = vi.fn().mockResolvedValue(new Response());
  vi.stubGlobal("fetch", spy);
  captureWebException(new Error("render failed"), {});
  const body = JSON.parse(spy.mock.calls[0][1].body);
  expect(body.properties.$current_url).toBe(
    `${window.location.origin}/p/[token]`,
  );
  window.history.replaceState({}, "", "/");
});

it.each(["l", "m"])(
  "redacts /%s/ list invite and map page links too",
  (prefix) => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "test-token");
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", "https://example.com");
    window.history.replaceState({}, "", `/${prefix}/private-capability123`);
    const spy = vi.fn().mockResolvedValue(new Response());
    vi.stubGlobal("fetch", spy);
    captureWebAnalyticsEvent("map_page_viewed", {
      $current_url: `https://example.com/${prefix}/private-capability123`,
    });
    const body = JSON.parse(spy.mock.calls[0][1].body);
    expect(body.properties.$current_url).toBe(
      `${window.location.origin}/${prefix}/[token]`,
    );
    expect(spy.mock.calls[0][1].body).not.toContain("private-capability123");
    window.history.replaceState({}, "", "/");
  },
);
