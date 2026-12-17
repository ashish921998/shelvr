import * as fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { normalizeExternalUrl } from "./externalUrl";
import { readPage } from "./pageRead";
import { fetchXPost } from "./readers/x";

const safeFetch = vi.hoisted(() => vi.fn());

vi.mock("./log", () => ({ logEvent: vi.fn() }));

vi.mock("./safeFetch", async (original) => ({
  ...(await original<typeof import("./safeFetch")>()),
  safeFetch,
}));

function html(url: string, body: string) {
  return {
    ok: true,
    finalUrl: url,
    status: 200,
    contentType: "text/html; charset=utf-8",
    bytes: new TextEncoder().encode(body),
  };
}

function json(url: string, body: unknown) {
  return {
    ok: true,
    finalUrl: url,
    status: 200,
    contentType: "application/json",
    bytes: new TextEncoder().encode(
      typeof body === "string" ? body : JSON.stringify(body),
    ),
  };
}

beforeEach(() => {
  safeFetch.mockReset();
});

describe("a page's cover image", () => {
  const PAGE = "https://example.com/post/1";
  const raw = fc.constantFrom(
    "/a.png",
    "a.png",
    "//cdn.example.com/a.png",
    "https://cdn.example.com/a.png?x=1",
    "http://user:pw@cdn.example.com/a.png",
    "https://cdn.example.com:8443/a.png",
    "https://user@cdn.example.com/a.png#frag",
    "javascript:alert(1)",
    "data:image/png;base64,AAAA",
    "ftp://cdn.example.com/a.png",
    "file:///etc/passwd",
    `https://cdn.example.com/${"a".repeat(2100)}.png`,
  );

  const RESOLVED: Record<string, string> = {
    "/a.png": "https://example.com/a.png",
    "a.png": "https://example.com/post/a.png",
    "//cdn.example.com/a.png": "https://cdn.example.com/a.png",
    "https://cdn.example.com/a.png?x=1": "https://cdn.example.com/a.png?x=1",
  };
  const REJECTED = [
    "javascript:alert(1)",
    "data:image/png;base64,AAAA",
    "ftp://cdn.example.com/a.png",
    "file:///etc/passwd",
  ];

  it("is kept only in the form a save may fetch", async () => {
    let kept = 0;
    let dropped = 0;
    await fc.assert(
      fc.asyncProperty(raw, async (value) => {
        safeFetch.mockImplementation(async (url: string) =>
          url === PAGE
            ? html(
                PAGE,
                `<html><head><meta property="og:image" content="${value}"><meta property="og:image:width" content="10"><meta property="og:image:height" content="5"></head><body></body></html>`,
              )
            : { ok: false, code: "http_error", status: 599 },
        );
        const read = await readPage(PAGE);
        expect(read.status).toBe("ok");
        if (read.status !== "ok") return;
        const hero = read.page.heroImageUrl;
        if (RESOLVED[value] !== undefined) expect(hero).toBe(RESOLVED[value]);
        if (REJECTED.includes(value)) expect(hero).toBeUndefined();
        if (hero === undefined) {
          dropped++;
          return;
        }
        kept++;
        const parsed = new URL(hero);
        expect(["http:", "https:"]).toContain(parsed.protocol);
        expect(parsed.username).toBe("");
        expect(parsed.password).toBe("");
        expect(parsed.port).toBe("");
        expect(hero).toBe(normalizeExternalUrl(hero));
      }),
    );
    expect(kept).toBeGreaterThan(0);
    expect(dropped).toBeGreaterThan(0);
  });
});

describe("a Pinterest pin whose page lands somewhere else", () => {
  const PIN = "https://www.pinterest.com/pin/643944446743403202/";
  const PINTEREST_HOSTS = [
    "www.pinterest.com",
    "pinterest.com",
    "in.pinterest.com",
    "uk.pinterest.com",
  ];
  const WIDGET =
    "https://widgets.pinterest.com/v3/pidgets/pins/info/?pin_ids=643944446743403202";
  const landing = fc.record({
    host: fc.constantFrom(
      ...PINTEREST_HOSTS,
      "example.com",
      "notpinterest.com",
    ),
    path: fc.constantFrom(
      "/",
      "/pin/643944446743403202/",
      "/someone/board/",
      "/login/",
    ),
    tail: fc.constantFrom("", "?show_error=true", "#x"),
  });

  it("is gone exactly when it lands on a Pinterest home page", async () => {
    let gone = 0;
    let read = 0;
    await fc.assert(
      fc.asyncProperty(landing, async ({ host, path, tail }) => {
        const finalUrl = `https://${host}${path}${tail}`;
        safeFetch.mockImplementation(async (url: string) => {
          if (url === WIDGET) return json(url, { data: [] });
          if (url === PIN)
            return html(
              finalUrl,
              '<html><head><meta property="og:title" content="Pinterest"></head></html>',
            );
          return { ok: false, code: "http_error", status: 599 };
        });
        const result = await readPage(PIN);
        const home = PINTEREST_HOSTS.includes(host) && path === "/";
        expect(result.status).toBe(home ? "gone" : "ok");
        if (home) gone++;
        else read++;
      }),
    );
    expect(gone).toBeGreaterThan(0);
    expect(read).toBeGreaterThan(0);
  });
});

describe("an X post", () => {
  const POST = "https://x.com/someone/status/1234567890123456789";
  const photo = (width: number, height: number) => ({
    type: "photo",
    media_url_https: "https://pbs.twimg.com/media/a.jpg",
    original_info: { width, height },
  });
  const article = {
    title: "Long read",
    preview_text: "A preview of the article",
    cover_media: {
      media_info: {
        original_img_url: "https://pbs.twimg.com/media/cover.jpg",
        original_img_width: 800,
        original_img_height: 400,
      },
    },
  };

  function serve(syndication: unknown, oembedText = "from oembed") {
    safeFetch.mockImplementation(async (url: string) => {
      const host = new URL(url).hostname;
      if (host === "cdn.syndication.twimg.com")
        return syndication as Record<string, unknown>;
      if (host === "publish.twitter.com")
        return json(url, {
          html: `<blockquote><p>${oembedText}</p>&mdash; Someone (@someone)</blockquote>`,
          author_url: "https://x.com/someone",
        });
      return { ok: false, code: "http_error", status: 599 };
    });
  }

  it("keeps no media or cover image from a post X marks sensitive, and keeps them otherwise", async () => {
    let shown = 0;
    let hidden = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.boolean(),
        fc.boolean(),
        fc.integer({ min: 1, max: 3 }),
        async (sensitive, asArticle, photos) => {
          const body = asArticle
            ? {
                user: { screen_name: "someone" },
                article,
                possibly_sensitive: sensitive,
              }
            : {
                text: "hello there",
                user: { screen_name: "someone" },
                possibly_sensitive: sensitive,
                mediaDetails: Array.from({ length: photos }, () =>
                  photo(300, 200),
                ),
              };
          serve(json("https://cdn.syndication.twimg.com/tweet-result", body));
          const page = await fetchXPost(POST);
          if (sensitive) {
            hidden++;
            expect(page.media).toBeUndefined();
            expect(page.heroImageUrl).toBeUndefined();
            expect(page.heroAspectRatio).toBeUndefined();
          } else {
            shown++;
            expect(page.heroImageUrl).toBeDefined();
          }
        },
      ),
    );
    expect(shown).toBeGreaterThan(0);
    expect(hidden).toBeGreaterThan(0);
  });

  it("falls back to the oEmbed reader whenever syndication gives nothing readable", async () => {
    const failures = fc.constantFrom<unknown>(
      { ok: false, code: "http_error", status: 500 },
      { ok: false, code: "http_error", status: 404 },
      { ok: false, code: "timeout" },
      { ok: false, code: "unsupported_content_type" },
      json("https://cdn.syndication.twimg.com/tweet-result", "not json"),
      json("https://cdn.syndication.twimg.com/tweet-result", {}),
      json("https://cdn.syndication.twimg.com/tweet-result", { text: 5 }),
      json("https://cdn.syndication.twimg.com/tweet-result", { text: "  " }),
      json("https://cdn.syndication.twimg.com/tweet-result", {
        article: { preview_text: "no title" },
      }),
    );
    await fc.assert(
      fc.asyncProperty(
        failures,
        fc.stringMatching(/^[a-z]{1,8}( [a-z]{1,8}){0,3}$/),
        async (syndication, text) => {
          serve(syndication, text);
          const page = await fetchXPost(POST);
          expect(page.content).toBe(text);
          expect(page.siteName).toBe("X");
          expect(page.author).toBe("@someone");
        },
      ),
    );
  });
});
