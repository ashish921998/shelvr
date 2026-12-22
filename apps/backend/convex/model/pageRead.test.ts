import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { linkEnrichment, pinterestPage, readPage } from "./pageRead";

const safeFetch = vi.hoisted(() => vi.fn());
const logEvent = vi.hoisted(() => vi.fn());

vi.mock("./log", () => ({ logEvent }));

vi.mock("./safeFetch", async (original) => ({
  ...(await original<typeof import("./safeFetch")>()),
  safeFetch,
}));

const PIN_URL =
  "https://www.pinterest.com/pin/25-easy-chicken-recipes-for-quick-healthy-dinners--643944446743403202/";
const WIDGET_URL =
  "https://widgets.pinterest.com/v3/pidgets/pins/info/?pin_ids=643944446743403202";
const SOURCE_URL = "https://neutraleating.com/chicken-recipes/";

const videoPin = {
  id: "643944446743403202",
  description:
    "These chicken recipes are all under 30 minutes &#127831; start to finish",
  link: SOURCE_URL,
  domain: "neutraleating.com",
  is_video: false,
  images: {
    "236x": {
      url: "https://i.pinimg.com/236x/7a/11/ce/7a11ce62e83fa836834f96c2e609c759.jpg",
      width: 236,
      height: 354,
    },
    "564x": {
      url: "https://i.pinimg.com/564x/7a/11/ce/7a11ce62e83fa836834f96c2e609c759.jpg",
      width: 564,
      height: 846,
    },
  },
  videos: { video_list: { V_HLSV4: { url: "https://v1.pinimg.com/x.m3u8" } } },
  board: { name: "Dinner Ideas" },
  pinner: { full_name: "Neutral Eating", username: "neutraleating" },
  rich_metadata: { title: "25 Healthy Chicken Recipes - Neutral Eating" },
};

function json(url: string, body: unknown) {
  return {
    ok: true,
    finalUrl: url,
    status: 200,
    contentType: "application/json; charset=utf-8",
    bytes: new TextEncoder().encode(JSON.stringify(body)),
  };
}

function video(snippet: Record<string, unknown>, id = "Ab_cd-Ef123") {
  return { items: [{ id, snippet }] };
}

function html(url: string, body: string) {
  return {
    ok: true,
    finalUrl: url,
    status: 200,
    contentType: "text/html; charset=utf-8",
    bytes: new TextEncoder().encode(body),
  };
}

const PIN_PAGE =
  '<html><head><meta property="og:title" content="Chicken | recipes"><meta property="og:image" content="https://i.pinimg.com/736x/7a/11/ce/x.jpg"><meta property="og:image:width" content="736"><meta property="og:image:height" content="1104"></head><body></body></html>';

const EMPTY_PIN_PAGE =
  '<html><head><meta property="og:site_name" content="Pinterest"></head><body></body></html>';

function serve(routes: Record<string, unknown>) {
  safeFetch.mockImplementation(
    async (url: string) =>
      routes[url] ?? { ok: false, code: "http_error", status: 599 },
  );
}

beforeEach(() => {
  safeFetch.mockReset();
  logEvent.mockReset();
  vi.stubEnv("YOUTUBE_API_KEY", "");
});

afterEach(() => vi.unstubAllEnvs());

describe("YouTube description reader", () => {
  const url = "https://www.youtube.com/watch?v=Ab_cd-Ef123";
  const oembed = {
    title: "Fallback title",
    author_name: "Fallback channel",
    thumbnail_url: "https://i.ytimg.com/fallback.jpg",
    thumbnail_width: 480,
    thumbnail_height: 360,
  };
  function serveVideo(snippet: Record<string, unknown>) {
    vi.stubEnv("YOUTUBE_API_KEY", "fixture-key");
    safeFetch.mockImplementation(async (endpoint: string) =>
      new URL(endpoint).hostname === "www.googleapis.com"
        ? json(
            endpoint,
            video({
              title: "Soup",
              channelTitle: "Cook",
              thumbnails: {
                high: {
                  url: "https://i.ytimg.com/soup.jpg",
                  width: 1280,
                  height: 720,
                },
              },
              ...snippet,
            }),
          )
        : json(endpoint, oembed),
    );
  }
  it.each([
    [1280, 720],
    [720, 1280],
  ])(
    "maps verified snippet fields and dimensions %i x %i",
    async (width, height) => {
      serveVideo({
        description: "Ingredients: beans. Simmer until tender.",
        thumbnails: {
          high: { url: "https://i.ytimg.com/soup.jpg", width, height },
        },
      });
      const result = await readPage(url);
      expect(result).toMatchObject({
        status: "ok",
        askForRecipe: true,
        page: {
          title: "Soup",
          author: "Cook",
          siteName: "YouTube",
          caption: true,
          content: "Ingredients: beans. Simmer until tender.",
          heroImageUrl: "https://i.ytimg.com/soup.jpg",
          heroAspectRatio: width / height,
        },
      });
      const [endpoint, options] = safeFetch.mock.calls[0];
      expect(new URL(endpoint).searchParams.get("part")).toBe("snippet");
      expect(new URL(endpoint).searchParams.get("id")).toBe("Ab_cd-Ef123");
      expect(options).toMatchObject({ timeoutMs: 15000, maxBytes: 64 * 1024 });
      expect(options.allowContentType("application/json")).toBe(true);
      expect(options.allowContentType("text/html")).toBe(false);
    },
  );
  it.each([undefined, "", "x".repeat(6001)])(
    "does not transcribe missing or over-limit descriptions",
    async (description) => {
      serveVideo({ description });
      expect(await readPage(url)).toMatchObject({
        status: "ok",
        askForRecipe: false,
      });
    },
  );
  it.each([
    {
      thumbnails: {
        high: { url: "https://i.ytimg.com/high.jpg", width: 480, height: 360 },
        maxres: {
          url: "https://i.ytimg.com/maxres.jpg",
          width: 1280,
          height: 720,
        },
        default: {
          url: "https://i.ytimg.com/default.jpg",
          width: 120,
          height: 90,
        },
      },
      selected: "https://i.ytimg.com/maxres.jpg",
      ratio: 1280 / 720,
    },
    {
      thumbnails: { high: { url: "https://i.ytimg.com/high.jpg" } },
      selected: "https://i.ytimg.com/high.jpg",
      ratio: undefined,
    },
  ])(
    "selects the best thumbnail without inventing missing dimensions: %#",
    async ({ thumbnails, selected, ratio }) => {
      serveVideo({ description: "Beans. Simmer.", thumbnails });
      const result = await readPage(url);
      expect(result).toMatchObject({
        status: "ok",
        askForRecipe: true,
        page: { heroImageUrl: selected },
      });
      expect(
        result.status === "ok" ? result.page.heroAspectRatio : "failed",
      ).toBe(ratio);
      expect(safeFetch).toHaveBeenCalledTimes(1);
    },
  );
  it("follows description links and lets markup win", async () => {
    serveVideo({ description: "Recipe: https://recipes.example/soup" });
    const primary = safeFetch.getMockImplementation()!;
    safeFetch.mockImplementation(async (endpoint: string) =>
      endpoint === "https://recipes.example/soup"
        ? html(
            endpoint,
            `<script type="application/ld+json">${JSON.stringify({
              "@type": "Recipe",
              name: "Soup",
              recipeIngredient: ["1 cup beans"],
              recipeInstructions: ["Simmer beans."],
            })}</script>`,
          )
        : primary(endpoint),
    );
    expect(await readPage(url)).toMatchObject({
      status: "ok",
      askForRecipe: false,
      page: { recipe: { ingredients: ["1 cup beans"] } },
    });
    const linkedOptions = safeFetch.mock.calls.find(
      ([endpoint]) => endpoint === "https://recipes.example/soup",
    )?.[1];
    expect(linkedOptions).toMatchObject({
      timeoutMs: 15000,
      maxBytes: 1024 * 1024,
    });
    expect(linkedOptions.allowContentType("text/html")).toBe(true);
    expect(linkedOptions.allowContentType("application/json")).toBe(false);
  });
  it.each(["https://linktr.ee/cook", "https://recipes.example/missing"])(
    "keeps captions when a linked recipe is skipped or fails: %s",
    async (link) => {
      serveVideo({ description: `Beans, simmer. ${link}` });
      const primary = safeFetch.getMockImplementation()!;
      safeFetch.mockImplementation(async (endpoint: string) =>
        endpoint === link
          ? { ok: false, code: "blocked_host" }
          : primary(endpoint),
      );
      expect(await readPage(url)).toMatchObject({
        status: "ok",
        askForRecipe: true,
      });
      expect(safeFetch).toHaveBeenCalledTimes(
        link.includes("linktr.ee") ? 1 : 2,
      );
    },
  );
  it.each([
    [
      "markup-less HTML",
      html(
        "https://recipes.example/soup",
        "<html><body>No structured recipe here.</body></html>",
      ),
    ],
    ["transient timeout", { ok: false, code: "timeout" }],
    ["transient network failure", { ok: false, code: "network_error" }],
  ])(
    "retains the exact caption result after linked %s",
    async (_, linkedResponse) => {
      const link = "https://recipes.example/soup";
      serveVideo({ description: `Beans. Simmer. ${link}` });
      const primary = safeFetch.getMockImplementation()!;
      safeFetch.mockImplementation(async (endpoint: string) =>
        endpoint === link ? linkedResponse : primary(endpoint),
      );
      expect(await readPage(url)).toEqual({
        status: "ok",
        askForRecipe: true,
        page: {
          title: "Soup",
          author: "Cook",
          siteName: "YouTube",
          heroImageUrl: "https://i.ytimg.com/soup.jpg",
          heroAspectRatio: 1280 / 720,
          content: `Beans. Simmer. ${link}`,
          caption: true,
        },
      });
      expect(safeFetch).toHaveBeenCalledTimes(2);
      expect(safeFetch.mock.calls[1][0]).toBe(link);
    },
  );
  it.each([
    "https://www.youtube.com/watch?v=Ab_cd-Ef123",
    "https://www.instagram.com/p/ABC123/",
  ])("skips social description links just like link hubs: %s", async (link) => {
    serveVideo({ description: `Beans. Simmer. ${link}` });
    expect(await readPage(url)).toMatchObject({
      status: "ok",
      askForRecipe: true,
      page: { caption: true, content: `Beans. Simmer. ${link}` },
    });
    expect(safeFetch).toHaveBeenCalledTimes(1);
  });
  it.each([
    [
      { ok: false, code: "http_error", status: 403 },
      "page_fetch_error:http_error",
    ],
    [
      { ok: false, code: "http_error", status: 401 },
      "page_fetch_error:http_error",
    ],
    [
      { ok: false, code: "http_error", status: 500 },
      "page_fetch_error:http_error",
    ],
    [{ ok: false, code: "network_error" }, "page_fetch_error:network_error"],
    [json(url, { items: [] }), "unreadable_video"],
    [json(url, video({ title: 42 })), "unreadable_video"],
    [json(url, null), "unreadable_video"],
    [
      json(url, video({ title: "Wrong video" }, "differentID")),
      "unreadable_video",
    ],
    [json(url, video({ title: "Soup", description: 42 })), "unreadable_video"],
    [
      { ...json(url, {}), bytes: new TextEncoder().encode("{bad") },
      "unexpected_error:SyntaxError",
    ],
    [new Error("fixture network rejection"), "unexpected_error:Error"],
    [
      {
        ...json(url, video({ title: "Soup", description: "Cut ingredients" })),
        truncated: true,
      },
      "unreadable_video",
    ],
  ])(
    "preserves the exact no-key oEmbed result on optional API failure %#",
    async (failure, category) => {
      safeFetch.mockImplementation(async (endpoint: string) =>
        json(endpoint, oembed),
      );
      const baseline = await readPage(url);
      expect(safeFetch).toHaveBeenCalledTimes(1);
      vi.stubEnv("YOUTUBE_API_KEY", "fixture-key");
      safeFetch.mockImplementation(async (endpoint: string) => {
        if (new URL(endpoint).hostname !== "www.googleapis.com")
          return json(endpoint, oembed);
        if (failure instanceof Error) throw failure;
        return failure;
      });
      expect(await readPage(url)).toEqual(baseline);
      expect(logEvent).toHaveBeenCalledExactlyOnceWith(
        "warn",
        "youtube_data_api_fallback",
        { error_category: category },
      );
    },
  );
  it.each([
    "https://youtube.com/shorts/Ab_cd-Ef123/extra",
    "https://youtube.com/watch",
    "https://youtube.com/watch?v=short",
    "https://youtu.be/",
    "https://youtube.com/embed/not-an-id",
    "https://youtube.com/live/Ab_cd-Ef123",
  ])(
    "does not request the Data API for unsupported video URLs: %s",
    async (unsupportedUrl) => {
      vi.stubEnv("YOUTUBE_API_KEY", "fixture-key");
      safeFetch.mockImplementation(async (endpoint: string) =>
        json(endpoint, oembed),
      );
      await readPage(unsupportedUrl);
      expect(safeFetch).toHaveBeenCalledTimes(1);
      expect(safeFetch.mock.calls[0][0]).toContain("/oembed?");
    },
  );
});

describe("pinterestPage", () => {
  it("keeps the description as the only content and the rest as fields", () => {
    expect(pinterestPage(videoPin)).toEqual({
      siteName: "Pinterest",
      author: "Neutral Eating",
      heroImageUrl:
        "https://i.pinimg.com/736x/7a/11/ce/7a11ce62e83fa836834f96c2e609c759.jpg",
      heroAspectRatio: 564 / 846,
      content:
        "These chicken recipes are all under 30 minutes 🍗 start to finish",
      caption: true,
      board: "Dinner Ideas",
      video: true,
      linkedUrl: SOURCE_URL,
      linkedTitle: "25 Healthy Chicken Recipes - Neutral Eating",
    });
  });

  it("decodes a pinner name Pinterest encoded more than once", () => {
    const pin = {
      ...videoPin,
      pinner: { full_name: "CatPawPrintables &amp;amp;amp; TheKnitNut" },
    };
    expect(pinterestPage(pin)?.author).toBe("CatPawPrintables & TheKnitNut");
  });

  it("does not call a photo pin a video", () => {
    const { videos: _videos, ...photoPin } = videoPin;
    expect(pinterestPage(photoPin)?.video).toBeUndefined();
    expect(
      pinterestPage({ ...photoPin, videos: { video_list: {} } })?.video,
    ).toBeUndefined();
  });

  it("drops a source link that leads back to Pinterest", () => {
    const page = pinterestPage({
      ...videoPin,
      link: "https://in.pinterest.com/pin/1/",
    });
    expect(page?.linkedUrl).toBeUndefined();
    expect(page?.linkedTitle).toBeUndefined();
  });

  it("returns nothing for a pin with neither image nor description", () => {
    expect(pinterestPage({ description: " ", images: {} })).toBeUndefined();
  });
});

describe("readPage for Pinterest pins", () => {
  it("reads the pin from the widget endpoint, not the oversized page", async () => {
    serve({ [WIDGET_URL]: json(WIDGET_URL, { data: [videoPin] }) });
    const read = await readPage(PIN_URL);
    expect(read).toMatchObject({
      status: "ok",
      askForRecipe: true,
      page: { siteName: "Pinterest", caption: true, board: "Dinner Ideas" },
    });
    expect(read).not.toHaveProperty("shortForm");
    expect(safeFetch).not.toHaveBeenCalledWith(PIN_URL, expect.anything());
  });

  it("takes the recipe from the pin's source page markup", async () => {
    const recipe = {
      "@context": "https://schema.org",
      "@type": "Recipe",
      name: "Honey garlic chicken",
      recipeIngredient: ["2 chicken breasts", "3 tbsp honey"],
      recipeInstructions: ["Sear the chicken.", "Glaze with honey."],
    };
    serve({
      [WIDGET_URL]: json(WIDGET_URL, { data: [videoPin] }),
      [SOURCE_URL]: html(
        SOURCE_URL,
        `<html><head><script type="application/ld+json">${JSON.stringify(recipe)}</script></head><body></body></html>`,
      ),
    });
    const read = await readPage(PIN_URL);
    expect(read.status === "ok" && read.page.recipe?.ingredients).toEqual(
      recipe.recipeIngredient,
    );
    expect(read.status === "ok" && read.askForRecipe).toBe(false);
  });

  it("follows a pin.it short link to the pin id", async () => {
    const shortUrl = "https://pin.it/4Vw0y6Zab";
    serve({
      [shortUrl]: html(
        "https://www.pinterest.com/pin/643944446743403202/sent/?invite_code=x",
        "<html></html>",
      ),
      [WIDGET_URL]: json(WIDGET_URL, { data: [videoPin] }),
    });
    const read = await readPage(shortUrl);
    expect(read.status === "ok" && read.page.siteName).toBe("Pinterest");
    expect(safeFetch).toHaveBeenCalledWith(
      shortUrl,
      expect.objectContaining({ maxRedirects: 5, maxBytes: 1024 * 1024 }),
    );
  });

  it("falls back to the pin page, not asking for a recipe, when the widget has no pin", async () => {
    serve({
      [WIDGET_URL]: json(WIDGET_URL, { data: [null] }),
      [PIN_URL]: html(PIN_URL, PIN_PAGE),
    });
    const read = await readPage(PIN_URL);
    expect(read).toMatchObject({
      status: "ok",
      askForRecipe: false,
      page: { title: "Chicken | recipes" },
    });
    expect(read.status === "ok" && read.page.incomplete).toBeUndefined();
  });

  it("marks the page read incomplete when the widget fails transiently", async () => {
    serve({
      [WIDGET_URL]: { ok: false, code: "http_error", status: 503 },
      [PIN_URL]: html(PIN_URL, EMPTY_PIN_PAGE),
    });
    const read = await readPage(PIN_URL);
    expect(read.status === "ok" && read.page.incomplete).toBe(true);
    expect(
      linkEnrichment(read.status === "ok" ? read : { status: "unreadable" }),
    ).toBe("partial");
  });

  it("marks the page read incomplete when the widget fetch throws", async () => {
    safeFetch.mockImplementation(async (url: string) => {
      if (url === WIDGET_URL) throw new Error("socket hang up");
      return url === PIN_URL
        ? html(PIN_URL, EMPTY_PIN_PAGE)
        : { ok: false, code: "http_error", status: 599 };
    });
    const read = await readPage(PIN_URL);
    expect(read.status === "ok" && read.page.incomplete).toBe(true);
  });

  it("fails as gone when a deleted pin's page 404s", async () => {
    safeFetch.mockImplementation(async (url: string) =>
      url === WIDGET_URL
        ? json(url, { data: [] })
        : { ok: false, code: "http_error", status: 404 },
    );
    expect((await readPage(PIN_URL)).status).toBe("gone");
  });

  it("fails a deleted pin as gone when its page redirects to Pinterest's home page", async () => {
    serve({
      [WIDGET_URL]: json(WIDGET_URL, { data: [] }),
      [PIN_URL]: html(
        "https://www.pinterest.com/?show_error=true",
        '<html><head><meta property="og:title" content="Pinterest"></head></html>',
      ),
    });
    expect((await readPage(PIN_URL)).status).toBe("gone");
  });

  it("fails a deleted pin.it pin as gone, reading the resolved pin page", async () => {
    const shortUrl = "https://pin.it/4Vw0y6Zab";
    const pinUrl = "https://www.pinterest.com/pin/643944446743403202/";
    safeFetch.mockImplementation(async (url: string) =>
      url === shortUrl
        ? html(pinUrl, "<html></html>")
        : url === WIDGET_URL
          ? json(url, { data: [] })
          : { ok: false, code: "http_error", status: 404 },
    );
    expect((await readPage(shortUrl)).status).toBe("gone");
    expect(safeFetch).toHaveBeenCalledWith(pinUrl, expect.anything());
    expect(safeFetch).toHaveBeenCalledTimes(3);
  });

  it("fails a pin.it code Pinterest does not know as gone", async () => {
    const shortUrl = "https://pin.it/unknown";
    serve({ [shortUrl]: html("https://www.pinterest.com/", "<html></html>") });
    expect((await readPage(shortUrl)).status).toBe("gone");
    expect(safeFetch).toHaveBeenCalledTimes(1);
  });

  it("does not follow links in the page fallback's body", async () => {
    const outside = "https://recipes.test/other";
    serve({
      [WIDGET_URL]: json(WIDGET_URL, { data: [null] }),
      [PIN_URL]: html(
        PIN_URL,
        `<html><head><meta property="og:title" content="Pin"></head><body><article><p>See ${outside} for the full recipe, and more text so the article body is long enough to be extracted as content here.</p></article></body></html>`,
      ),
    });
    await readPage(PIN_URL);
    expect(safeFetch).not.toHaveBeenCalledWith(outside, expect.anything());
  });
});

const INSTAGRAM_SHELL =
  '<html><head><title>Instagram</title><meta property="og:title" content="Instagram" /></head><body></body></html>';

const BROKEN_EMBED =
  '<div class="_aa4c"><div class="EmbedBrokenMedia"><p>This post may be broken, or the post may have been removed.</p></div></div>';

describe("readPage for Instagram posts", () => {
  it.each([
    ["Beans. Simmer for 20 minutes.", false, true],
    ["A lovely sunset today.", false, true],
    ["Beans…", true, false],
    ["x".repeat(6001), false, false],
    ["Beans. Simmer.", true, false],
    ["", false, false],
  ])(
    "uses only complete verified captions: %#",
    async (caption, truncated, eligible) => {
      const url = "https://www.instagram.com/p/ABC123/";
      const embedUrl = `${url}embed/captioned/`;
      serve({
        [url]: html(url, INSTAGRAM_SHELL),
        [embedUrl]: {
          ...html(
            embedUrl,
            `<div class="Caption"><a class="CaptionUsername">cook</a>${caption}<div class="CaptionComments"></div></div>`,
          ),
          truncated,
        },
      });
      const result = await readPage(url);
      expect(result).toMatchObject({ status: "ok", askForRecipe: eligible });
      if (result.status === "ok") {
        expect(result.page.caption).toBe(caption === "" ? undefined : true);
        expect(result.page.recipe).toBeUndefined();
      }
    },
  );
  it("keeps the embed's caption when Instagram refuses the post page", async () => {
    const reelUrl = "https://www.instagram.com/reel/AAAAAAAAAAA/";
    serve({
      [reelUrl]: { ok: false, code: "http_error", status: 429 },
      [`${reelUrl}embed/captioned/`]: html(
        reelUrl,
        '<div class="Caption"><a class="CaptionUsername">cook</a>Garlic noodles\nBoil, toss, eat.<div class="CaptionComments"></div></div>',
      ),
    });
    const read = await readPage(reelUrl);
    expect(read).toMatchObject({
      status: "ok",
      page: {
        title: "Garlic noodles",
        author: "@cook",
        caption: true,
      },
    });
    expect(read.status === "ok" && read.page.incomplete).toBeUndefined();
    expect(linkEnrichment(read.status === "ok" ? read : undefined)).toBe(
      undefined,
    );
  });

  it("still fails when Instagram refuses the post page and the embed has no post", async () => {
    const reelUrl = "https://www.instagram.com/reel/AAAAAAAAAAA/";
    serve({
      [reelUrl]: { ok: false, code: "http_error", status: 429 },
      [`${reelUrl}embed/captioned/`]: html(
        reelUrl,
        "<html><body></body></html>",
      ),
    });
    const read = await readPage(reelUrl);
    expect(read.status).not.toBe("ok");
  });

  it("fails a deleted reel as gone instead of saving it blank", async () => {
    const reelUrl = "https://www.instagram.com/reel/AAAAAAAAAAA/";
    serve({
      [reelUrl]: html(reelUrl, INSTAGRAM_SHELL),
      [`${reelUrl}embed/captioned/`]: html(reelUrl, BROKEN_EMBED),
    });
    await expect(readPage(reelUrl)).resolves.toMatchObject({ status: "gone" });
  });

  it("fails a share link to a deleted reel as gone", async () => {
    const shareUrl = "https://www.instagram.com/share/reel/BAbc123xyz/";
    const reelUrl = "https://www.instagram.com/reel/AAAAAAAAAAA/";
    serve({
      [shareUrl]: html(reelUrl, INSTAGRAM_SHELL),
      [`${reelUrl}embed/captioned/`]: html(reelUrl, BROKEN_EMBED),
    });
    await expect(readPage(shareUrl)).resolves.toMatchObject({
      status: "gone",
    });
  });

  it.each([
    ["the page", true, false, BROKEN_EMBED],
    ["the embed", false, true, BROKEN_EMBED],
    ["the embed, before its broken-media box,", false, true, "<html><body>"],
  ])(
    "keeps a post retryable, not gone, when %s was cut short",
    async (_, pageCut, embedCut, embedBody) => {
      const reelUrl = "https://www.instagram.com/reel/AAAAAAAAAAA/";
      const cut = (read: ReturnType<typeof html>, isCut: boolean) =>
        isCut ? { ...read, truncated: true } : read;
      serve({
        [reelUrl]: cut(html(reelUrl, INSTAGRAM_SHELL), pageCut),
        [`${reelUrl}embed/captioned/`]: cut(html(reelUrl, embedBody), embedCut),
      });
      const read = await readPage(reelUrl);
      expect(read).toMatchObject({
        status: "ok",
        page: { truncated: true, incomplete: true },
      });
      expect(linkEnrichment(read.status === "ok" ? read : undefined)).toBe(
        "partial",
      );
    },
  );

  it.each([
    ["a /share/p/ link", "https://www.instagram.com/share/p/BAbc123xyz/", "p"],
    ["a /tv/ link", "https://www.instagram.com/tv/AAAAAAAAAAA/", "tv"],
  ])("fails %s to a deleted post as gone", async (_, url, kind) => {
    const postUrl = `https://www.instagram.com/${kind}/AAAAAAAAAAA/`;
    serve({
      [url]: html(postUrl, INSTAGRAM_SHELL),
      [`${postUrl}embed/captioned/`]: html(postUrl, BROKEN_EMBED),
    });
    await expect(readPage(url)).resolves.toMatchObject({ status: "gone" });
  });

  it("marks a /p/ post short-form video when its card says video", async () => {
    const postUrl = "https://www.instagram.com/p/fA9uwTtkSN/";
    serve({
      [postUrl]: html(
        postUrl,
        '<html><head><meta name="twitter:title" content="Diego (@diegoquinteiro) &#x2022; Instagram video" /></head></html>',
      ),
    });
    const read = await readPage(postUrl);
    expect(read).toMatchObject({
      status: "ok",
      page: { video: true },
      shortForm: { site: "Instagram", video: true },
    });
  });

  it("still follows the caption's link to its recipe", async () => {
    const postUrl = "https://www.instagram.com/p/ABC123/";
    const embedUrl = "https://www.instagram.com/p/ABC123/embed/captioned/";
    const recipeUrl = "https://example.com/honey-chicken/";
    const recipe = {
      "@context": "https://schema.org",
      "@type": "Recipe",
      name: "Honey chicken",
      recipeIngredient: ["2 chicken breasts", "3 tbsp honey"],
      recipeInstructions: ["Sear the chicken.", "Glaze with honey."],
    };
    serve({
      [postUrl]: html(postUrl, "<html><head></head><body></body></html>"),
      [embedUrl]: html(
        embedUrl,
        `<div class="Caption"><a class="CaptionUsername">cook</a>Honey chicken, recipe at ${recipeUrl}<div class="CaptionComments"></div></div>`,
      ),
      [recipeUrl]: html(
        recipeUrl,
        `<html><head><script type="application/ld+json">${JSON.stringify(recipe)}</script></head><body></body></html>`,
      ),
    });
    const read = await readPage(postUrl);
    expect(read.status === "ok" && read.page.recipe?.ingredients).toEqual(
      recipe.recipeIngredient,
    );
    expect(read).toMatchObject({
      askForRecipe: false,
      page: { caption: true },
    });
  });
  it("finds the recipe behind a later caption link when a sponsor's comes first", async () => {
    const postUrl = "https://www.instagram.com/p/ABC124/";
    const embedUrl = "https://www.instagram.com/p/ABC124/embed/captioned/";
    const sponsorUrl = "https://shop.example.com/pans";
    const recipeUrl = "https://example.com/lemon-pasta/";
    const recipe = {
      "@context": "https://schema.org",
      "@type": "Recipe",
      name: "Lemon pasta",
      recipeIngredient: ["200 g spaghetti", "1 lemon"],
      recipeInstructions: ["Boil the pasta.", "Toss with lemon."],
    };
    serve({
      [postUrl]: html(postUrl, "<html><head></head><body></body></html>"),
      [embedUrl]: html(
        embedUrl,
        `<div class="Caption"><a class="CaptionUsername">cook</a>Lemon pasta. My pan: ${sponsorUrl} Recipe: ${recipeUrl}<div class="CaptionComments"></div></div>`,
      ),
      [sponsorUrl]: html(
        sponsorUrl,
        "<html><head></head><body>Pans</body></html>",
      ),
      [recipeUrl]: html(
        recipeUrl,
        `<html><head><script type="application/ld+json">${JSON.stringify(recipe)}</script></head><body></body></html>`,
      ),
    });
    const read = await readPage(postUrl);
    expect(read.status === "ok" && read.page.recipe?.ingredients).toEqual(
      recipe.recipeIngredient,
    );
  });

  describe("with two caption links", () => {
    const postUrl = "https://www.instagram.com/p/ABC125/";
    const embedUrl = "https://www.instagram.com/p/ABC125/embed/captioned/";
    const firstUrl = "https://example.com/lemon-pasta/";
    const secondUrl = "https://example.org/garlic-bread/";

    function recipePage(url: string, name: string) {
      const recipe = {
        "@context": "https://schema.org",
        "@type": "Recipe",
        name,
        recipeIngredient: [`1 ${name}`],
        recipeInstructions: [`Make the ${name}.`],
      };
      return html(
        url,
        `<html><head><script type="application/ld+json">${JSON.stringify(recipe)}</script></head><body></body></html>`,
      );
    }

    function serveCaption(first: unknown, second: unknown) {
      serve({
        [postUrl]: html(postUrl, "<html><head></head><body></body></html>"),
        [embedUrl]: html(
          embedUrl,
          `<div class="Caption"><a class="CaptionUsername">cook</a>Pasta: ${firstUrl} Bread: ${secondUrl}<div class="CaptionComments"></div></div>`,
        ),
        [firstUrl]: first,
        [secondUrl]: second,
      });
    }

    it("returns the first link's recipe without waiting for a slower later link", async () => {
      serveCaption(recipePage(firstUrl, "pasta"), new Promise(() => {}));
      const read = await Promise.race([
        readPage(postUrl),
        new Promise((resolve) => setTimeout(resolve, 1000, "waited")),
      ]);
      expect(read).toMatchObject({
        status: "ok",
        page: { recipe: { ingredients: ["1 pasta"] } },
      });
    });

    it("fetches no caption link when asked for the caption only", async () => {
      serveCaption(
        recipePage(firstUrl, "pasta"),
        recipePage(secondUrl, "bread"),
      );
      const read = await readPage(postUrl, { captionOnly: true });
      expect(read).toMatchObject({ status: "ok" });
      expect(read.status === "ok" && read.page.recipe).toBeUndefined();
      const fetched = safeFetch.mock.calls.map(([endpoint]) => endpoint);
      expect(fetched).not.toContain(firstUrl);
      expect(fetched).not.toContain(secondUrl);
    });

    it("keeps the first link's recipe when a later link answers first", async () => {
      serveCaption(
        new Promise((resolve) =>
          setTimeout(resolve, 50, recipePage(firstUrl, "pasta")),
        ),
        recipePage(secondUrl, "bread"),
      );
      const read = await readPage(postUrl);
      expect(read.status === "ok" && read.page.recipe?.ingredients).toEqual([
        "1 pasta",
      ]);
    });
  });
});

describe("readPage for a TikTok whose oEmbed has no caption", () => {
  const url = "https://www.tiktok.com/@dens/video/7621235470587989270";
  const endpoint = `https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`;
  const caption = "3 days in Mexico City\n\nLunch at Contramar";
  const tregPost = {
    success: true,
    aweme_detail: {
      desc: caption,
      aweme_id: "7621235470587989270",
      author: { unique_id: "dens", nickname: "Den" },
      video: {
        width: 576,
        height: 1024,
        cover: { url_list: ["https://p16.tiktokcdn-us.com/cover.jpeg"] },
      },
    },
  };
  const fetchMock = vi.fn();
  const answer = (body: unknown, status = 200) =>
    fetchMock.mockImplementation(
      async () => new Response(JSON.stringify(body), { status }),
    );

  beforeEach(() => {
    vi.stubEnv("TREG_API_KEY", "unit-test-only");
    vi.stubEnv("VIDEO_TRANSCRIPTS_ENABLED", "true");
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    serve({ [endpoint]: json(endpoint, { type: "video", version: "1.0" }) });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("reads the whole post from Treg once the caller allows the paid read", async () => {
    answer(tregPost);
    const read = await readPage(url, {
      claimPaidRead: () => Promise.resolve(true),
    });

    expect(read.status === "ok" && read.page).toMatchObject({
      title: "3 days in Mexico City",
      content: caption,
      caption: true,
      author: "@dens",
      siteName: "TikTok",
      postUrl: url,
      heroImageUrl: "https://p16.tiktokcdn-us.com/cover.jpeg",
      heroAspectRatio: 576 / 1024,
    });
    expect(linkEnrichment(read.status === "ok" ? read : undefined)).toBe(
      undefined,
    );
    const called = new URL(String(fetchMock.mock.calls[0][0]));
    expect(called.pathname).toBe("/call/scrapecreators.tiktok.video.detail");
    expect(called.searchParams.get("url")).toBe(url);
  });

  it("stays free for a caller that allows no paid read", async () => {
    const read = await readPage(url);

    expect(read.status === "ok" && read.page.incomplete).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stays free once the claim is refused", async () => {
    const read = await readPage(url, {
      claimPaidRead: () => Promise.resolve(false),
    });

    expect(read.status === "ok" && read.page.incomplete).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("spends no claim while the switch is off", async () => {
    vi.stubEnv("VIDEO_TRANSCRIPTS_ENABLED", "false");
    const claimPaidRead = vi.fn(() => Promise.resolve(true));
    const read = await readPage(url, { claimPaidRead });

    expect(read.status === "ok" && read.page.incomplete).toBe(true);
    expect(claimPaidRead).not.toHaveBeenCalled();
  });

  it("spends no claim when oEmbed has the caption", async () => {
    serve({ [endpoint]: json(endpoint, { title: caption }) });
    const claimPaidRead = vi.fn(() => Promise.resolve(true));
    const read = await readPage(url, { claimPaidRead });

    expect(read.status === "ok" && read.page.content).toBe(caption);
    expect(claimPaidRead).not.toHaveBeenCalled();
  });

  it.each([
    ["Treg fails", { error: "down" }, 500],
    ["the post is missing", { success: false, error: "not_found" }, 200],
    ["the reply has another shape", { aweme_detail: { desc: 7 } }, 200],
  ])("keeps the save retryable when %s", async (_case, body, status) => {
    answer(body, status);
    const read = await readPage(url, {
      claimPaidRead: () => Promise.resolve(true),
    });

    expect(read.status === "ok" && read.page).toMatchObject({
      incomplete: true,
      siteName: "TikTok",
    });
  });
});

describe("readPage for TikTok videos", () => {
  it("keeps an empty oEmbed response retryable", async () => {
    const url = "https://www.tiktok.com/@cook/video/7350000000000000000";
    const endpoint = `https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`;
    serve({
      [endpoint]: json(endpoint, { status_msg: "temporarily unavailable" }),
    });
    const read = await readPage(url);
    expect(read.status).toBe("ok");
    expect(linkEnrichment(read.status === "ok" ? read : undefined)).toBe(
      "partial",
    );
  });
  it("titles the save with the caption's first line and keeps the rest as content", async () => {
    const videoUrl = "https://www.tiktok.com/@cook/video/7350000000000000000";
    const caption = `${"Crispy chilli oil noodles ".repeat(6)}\n\n#noodles #recipe`;
    serve({
      [`https://www.tiktok.com/oembed?url=${encodeURIComponent(videoUrl)}`]: {
        ok: true,
        finalUrl: videoUrl,
        status: 200,
        contentType: "application/json",
        bytes: new TextEncoder().encode(
          JSON.stringify({ title: caption, author_unique_id: "cook" }),
        ),
      },
    });
    const read = await readPage(videoUrl);
    expect(read.status === "ok" && read.page.title).toBe(
      "Crispy chilli oil noodles ".repeat(6).slice(0, 100),
    );
    expect(read.status === "ok" && read.page.content).toBe(caption);
  });
});

describe("readPage for YouTube videos", () => {
  const videoUrl = "https://youtu.be/dQw4w9WgXcQ";
  const oEmbedUrl = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(videoUrl)}`;

  it("reads the title, channel and thumbnail from oEmbed", async () => {
    serve({
      [oEmbedUrl]: json(oEmbedUrl, {
        title: "Never Gonna Give You Up",
        author_name: "Rick Astley",
        thumbnail_url: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
        thumbnail_width: 480,
        thumbnail_height: 360,
      }),
    });
    await expect(readPage(videoUrl)).resolves.toMatchObject({
      status: "ok",
      page: {
        title: "Never Gonna Give You Up",
        siteName: "YouTube",
        author: "Rick Astley",
        heroImageUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
        heroAspectRatio: 480 / 360,
      },
    });
    expect(safeFetch).toHaveBeenCalledTimes(1);
  });

  it("falls back to the page when oEmbed refuses the link", async () => {
    serve({
      [oEmbedUrl]: { ok: false, code: "http_error", status: 401 },
      [videoUrl]: html(
        videoUrl,
        '<html><head><meta property="og:title" content="A private video"></head><body></body></html>',
      ),
    });
    await expect(readPage(videoUrl)).resolves.toMatchObject({
      status: "ok",
      page: { title: "A private video" },
    });
    const read = await readPage(videoUrl);
    expect(read.status === "ok" && read.page.incomplete).toBeFalsy();
  });

  it.each([
    ["times out", { ok: false, code: "timeout" }],
    ["is rate limited", { ok: false, code: "http_error", status: 429 }],
    ["answers without a title", json(oEmbedUrl, {})],
  ])("keeps the save retryable when oEmbed %s", async (_, answer) => {
    serve({
      [oEmbedUrl]: answer,
      [videoUrl]: html(
        videoUrl,
        "<html><head><title>Before you continue to YouTube</title></head><body></body></html>",
      ),
    });
    await expect(readPage(videoUrl)).resolves.toMatchObject({
      status: "ok",
      page: { incomplete: true },
    });
  });
});

describe("readPage on a Google Maps list", () => {
  const LIST_ID = "PiSwyqmbpwpP_Nr5sAang4x5QxbKwA";
  const SHORT = "https://maps.app.goo.gl/MMjvFNWpUTjiupHc9";
  const LANDED = `https://www.google.com/maps/@35.68,136.48,8z/data=!4m2!11m1!2s${LIST_ID}?entry=ttu`;
  const ENDPOINT = `https://www.google.com/maps/preview/entitylist/getlist?authuser=0&hl=en&gl=us&pb=!1m4!1s${LIST_ID}!2e1!3m1!1e1!2e2!3e2!4i500!16b1`;

  function entry(
    name: string,
    note: string,
    address: string,
    lat: number,
    lng: number,
  ) {
    return [
      null,
      [
        null,
        null,
        `${name}, ${address}`,
        null,
        address,
        [null, null, lat, lng],
        ["1", "2"],
        "/g/x",
      ],
      name,
      note,
    ];
  }

  function listBody(entries: unknown[]) {
    return (
      ")]}'\n" +
      JSON.stringify([
        [
          [LIST_ID, 1],
          4,
          [2, 1, `https://www.google.com/maps/placelists/list/${LIST_ID}`],
          ["Sam Lee", "https://example.invalid/a.png", "1"],
          "Tokyo",
          "Where to eat",
          null,
          null,
          entries,
          null,
          null,
          null,
          entries.length,
        ],
      ])
    );
  }

  function text(url: string, body: string) {
    return {
      ok: true,
      finalUrl: url,
      status: 200,
      contentType: "application/json; charset=utf-8",
      bytes: new TextEncoder().encode(body),
    };
  }

  const ENTRIES = [
    entry("Marcy Land", "Uni ramen", "Minato City, Tokyo", 35.6669, 139.712),
    entry("Mori Mori Tei", "", "115 Oiwake, Karuizawa", 36.34, 138.59),
  ];

  it("follows a share link to the list and reads its places", async () => {
    safeFetch.mockImplementation(async (url: string) =>
      url === SHORT
        ? html(LANDED, "<html></html>")
        : url === ENDPOINT
          ? text(ENDPOINT, listBody(ENTRIES))
          : { ok: false, code: "http_error", status: 599 },
    );
    const read = await readPage(SHORT);
    expect(read).toMatchObject({
      status: "ok",
      page: {
        title: "Tokyo",
        description: "Where to eat",
        author: "Sam Lee",
        siteName: "Google Maps",
        content: "Marcy Land — Uni ramen\nMori Mori Tei",
        placeList: [
          {
            name: "Marcy Land",
            note: "Uni ramen",
            address: "Minato City, Tokyo",
            lat: 35.6669,
            lng: 139.712,
          },
          {
            name: "Mori Mori Tei",
            address: "115 Oiwake, Karuizawa",
            lat: 36.34,
            lng: 138.59,
          },
        ],
      },
    });
    expect(safeFetch.mock.calls[0][1].headers["User-Agent"]).toBe(
      "Mozilla/5.0",
    );
  });

  it("reads a list link without following anything", async () => {
    const url = `https://www.google.com/maps/placelists/list/${LIST_ID}`;
    serve({ [ENDPOINT]: text(ENDPOINT, listBody(ENTRIES)) });
    const read = await readPage(url);
    expect(read.status === "ok" && read.page.placeList).toHaveLength(2);
    expect(safeFetch).toHaveBeenCalledTimes(1);
  });

  it("finds the list in the page Google serves in place of the redirect", async () => {
    safeFetch.mockImplementation(async (url: string) =>
      url === SHORT
        ? html(
            SHORT,
            `<script>location.href="https:\\/\\/www.google.com\\/maps\\/placelists\\/list\\/${LIST_ID}"</script>`.replaceAll(
              "\\/",
              "/",
            ),
          )
        : url === ENDPOINT
          ? text(ENDPOINT, listBody(ENTRIES))
          : { ok: false, code: "http_error", status: 599 },
    );
    const read = await readPage(SHORT);
    expect(read.status === "ok" && read.page.title).toBe("Tokyo");
  });

  it("reads a shared single place as a page, not as a list another page names", async () => {
    const place = "https://www.google.com/maps/place/Savoy/@35.65,139.73,17z";
    safeFetch.mockImplementation(async (url: string) =>
      url === SHORT
        ? html(
            place,
            `<html><head><title>Savoy</title></head><body>/placelists/list/${LIST_ID}</body></html>`,
          )
        : url === place
          ? html(place, "<html><head><title>Savoy</title></head></html>")
          : { ok: false, code: "http_error", status: 599 },
    );
    const read = await readPage(SHORT);
    expect(read.status === "ok" && read.page.placeList).toBeUndefined();
    expect(safeFetch).not.toHaveBeenCalledWith(ENDPOINT, expect.anything());
  });

  it("reads a list Google no longer shows as gone", async () => {
    serve({ [ENDPOINT]: text(ENDPOINT, `)]}'\n[null,null,[4,"${LIST_ID}"]]`) });
    const read = await readPage(
      `https://www.google.com/maps/placelists/list/${LIST_ID}`,
    );
    expect(read.status).toBe("gone");
  });

  it("reads the link as a page when Google answers with something else", async () => {
    const url = `https://www.google.com/maps/placelists/list/${LIST_ID}`;
    serve({
      [ENDPOINT]: text(ENDPOINT, "<html>Before you continue</html>"),
      [url]: html(url, "<html><head><title>Tokyo</title></head></html>"),
    });
    const read = await readPage(url);
    expect(read).toMatchObject({ status: "ok", page: { title: "Tokyo" } });
    expect(read.status === "ok" && read.page.placeList).toBeUndefined();
  });

  it.each([403, 404, 429])(
    "reads the link as a page when the list endpoint answers %i",
    async (status) => {
      const url = `https://www.google.com/maps/placelists/list/${LIST_ID}`;
      safeFetch.mockImplementation(async (requested: string) =>
        requested === url
          ? html(url, "<html><head><title>Tokyo</title></head></html>")
          : { ok: false, code: "http_error", status },
      );
      const read = await readPage(url);
      expect(read).toMatchObject({ status: "ok", page: { title: "Tokyo" } });
      expect(safeFetch).toHaveBeenCalledWith(ENDPOINT, expect.anything());
    },
  );

  it("skips entries with no name and coordinates out of range", async () => {
    serve({
      [ENDPOINT]: text(
        ENDPOINT,
        listBody([
          [null, [null, null, "x", null, "", [null, null, 999, 139]], null, ""],
          entry("Savoy", "", "", 95, 139),
        ]),
      ),
    });
    const read = await readPage(
      `https://www.google.com/maps/placelists/list/${LIST_ID}`,
    );
    expect(read.status === "ok" && read.page.placeList).toEqual([
      { name: "Savoy" },
    ]);
  });
});

describe("reader signals for content that is absent, not unavailable", () => {
  const captionEmbed = (url: string) =>
    html(
      url,
      '<div class="Caption"><a class="CaptionUsername">cook</a>Lisbon eats: Santelmo<div class="CaptionComments"></div></div>',
    );

  it.each([
    [
      "a post link, which may be a video",
      "https://www.instagram.com/p/AAAAAAAAAAA/",
      false,
    ],
    ["a truncated embed", "https://www.instagram.com/reel/AAAAAAAAAAA/", true],
  ])(
    "keeps a refused Instagram post page partial for %s",
    async (_case, url, truncated) => {
      serve({
        [url]: { ok: false, code: "http_error", status: 429 },
        [`${url}embed/captioned/`]: { ...captionEmbed(url), truncated },
      });
      const read = await readPage(url);
      expect(read.status === "ok" && read.page.incomplete).toBe(true);
      expect(linkEnrichment(read.status === "ok" ? read : undefined)).toBe(
        "partial",
      );
    },
  );

  it("keeps a refused Instagram post page partial when the embed has no caption", async () => {
    const url = "https://www.instagram.com/reel/AAAAAAAAAAA/";
    serve({
      [url]: { ok: false, code: "http_error", status: 429 },
      [`${url}embed/captioned/`]: html(
        url,
        '<img class="EmbeddedMediaImage" src="https://scontent.cdninstagram.com/poster.jpg">',
      ),
    });
    const read = await readPage(url);
    expect(read.status === "ok" && read.page.incomplete).toBe(true);
  });

  describe("TikTok paid read", () => {
    const url = "https://www.tiktok.com/@dens/video/7621235470587989270";
    const endpoint = `https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`;
    const fetchMock = vi.fn();
    const tregDetail = (desc: unknown) =>
      fetchMock.mockImplementation(
        async () =>
          new Response(
            JSON.stringify({
              success: true,
              aweme_detail: {
                desc,
                aweme_id: "7621235470587989270",
                author: { unique_id: "dens" },
              },
            }),
          ),
      );

    beforeEach(() => {
      vi.stubEnv("TREG_API_KEY", "unit-test-only");
      vi.stubEnv("VIDEO_TRANSCRIPTS_ENABLED", "true");
      fetchMock.mockReset();
      vi.stubGlobal("fetch", fetchMock);
      serve({ [endpoint]: json(endpoint, { type: "video", version: "1.0" }) });
    });

    afterEach(() => vi.unstubAllGlobals());

    it.each(["", "   ", null, undefined])(
      "keeps the save partial when the paid read returns no caption: %j",
      async (desc) => {
        tregDetail(desc);
        const read = await readPage(url, {
          claimPaidRead: () => Promise.resolve(true),
        });
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(read.status === "ok" && read.page.incomplete).toBe(true);
        expect(read.status === "ok" && read.page.speechOnly).toBeUndefined();
        expect(linkEnrichment(read.status === "ok" ? read : undefined)).toBe(
          "partial",
        );
      },
    );
  });
});
