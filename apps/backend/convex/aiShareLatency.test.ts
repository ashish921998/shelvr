// @vitest-environment edge-runtime
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readShareProgress } from "./items";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { rateLimiter } from "./model/rateLimiter";
import {
  newConvexTest,
  insertConsentingUser,
  setTestConsent,
} from "./test.setup";

const streamObject = vi.hoisted(() => vi.fn());
const generateObject = vi.hoisted(() => vi.fn());
const readPage = vi.hoisted(() => vi.fn());
const safeFetch = vi.hoisted(() => vi.fn());
const afterMonidStep = vi.hoisted(() => vi.fn());
vi.mock("ai", async (original) => ({
  ...(await original<typeof import("ai")>()),
  generateObject,
  streamObject,
}));
vi.mock("./model/pageRead", async (original) => ({
  ...(await original<typeof import("./model/pageRead")>()),
  readPage,
}));
vi.mock("./model/videoTranscript", async (original) => {
  const real = await original<typeof import("./model/videoTranscript")>();
  return {
    ...real,
    fetchMonidTranscript: async (
      ...args: Parameters<typeof real.fetchMonidTranscript>
    ) => {
      const text = await real.fetchMonidTranscript(...args);
      await afterMonidStep();
      return text;
    },
  };
});
vi.mock("./model/safeFetch", async (original) => ({
  ...(await original<typeof import("./model/safeFetch")>()),
  safeFetch,
}));

type Scenario = {
  name: string;
  site: "Instagram" | "TikTok";
  readMs: number;
  caption: string | undefined;
  captionNamesAt: number[];
  captionPlaces: string[];
  classifyMs: number;
  placesVideo: boolean;
  transcriptMs: number;
  spokenNamesAt: number[];
  spokenPlaces: string[];
  speechMs: number;
  posterMs: number;
};

const SCENARIOS: Scenario[] = [
  {
    name: "Reel whose caption names the places",
    site: "Instagram",
    readMs: 1500,
    caption: "Lisbon eats: Santelmo, Antiga, Tasca do Chico",
    captionNamesAt: [1200, 2000, 2400],
    captionPlaces: ["Santelmo", "Antiga", "Tasca do Chico"],
    classifyMs: 3000,
    placesVideo: false,
    transcriptMs: 5000,
    spokenNamesAt: [],
    spokenPlaces: [],
    speechMs: 3000,
    posterMs: 1500,
  },
  {
    name: "TikTok with no caption, places only spoken",
    site: "TikTok",
    readMs: 1500,
    caption: undefined,
    captionNamesAt: [],
    captionPlaces: [],
    classifyMs: 2500,
    placesVideo: false,
    transcriptMs: 5000,
    spokenNamesAt: [1500, 2500],
    spokenPlaces: ["Santelmo", "Antiga"],
    speechMs: 3000,
    posterMs: 1000,
  },
  {
    name: "Reel the model marks as a places video",
    site: "Instagram",
    readMs: 1500,
    caption: "Best food in Lisbon 🇵🇹 Santelmo",
    captionNamesAt: [1500],
    captionPlaces: ["Santelmo"],
    classifyMs: 3000,
    placesVideo: true,
    transcriptMs: 5000,
    spokenNamesAt: [1500],
    spokenPlaces: ["Antiga"],
    speechMs: 3000,
    posterMs: 1500,
  },
];

const URLS = {
  Instagram: "https://www.instagram.com/reel/C0000000000/",
  TikTok: "https://www.tiktok.com/@eats/video/7350000000000000000",
};
const POSTER = "https://cdn.example.test/poster.png";
const PNG_1080_BY_1920 = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44,
  0x52, 0, 0, 0x04, 0x38, 0, 0, 0x07, 0x80, 8, 2, 0, 0, 0,
]);
const realTimeout = globalThis.setTimeout;
const settle = async () => {
  let quiet = 0;
  let count = vi.getTimerCount();
  for (let i = 0; i < 400 && quiet < 15; i++) {
    await new Promise((r) => realTimeout(r, 2));
    const next = vi.getTimerCount();
    quiet = next === count ? quiet + 1 : 0;
    count = next;
  }
};

let tregAnswered = 0;
const waitUnlessAborted = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });
const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

function stream(
  namesAt: number[],
  places: string[],
  totalMs: number,
  object: object,
) {
  const done = wait(totalMs).then(() => object);
  async function* partials() {
    let elapsed = 0;
    for (const [index, at] of namesAt.entries()) {
      await wait(at - elapsed);
      elapsed = at;
      yield { places: places.slice(0, index + 1), title: "t" };
    }
    await done;
  }
  return { partialObjectStream: partials(), object: done };
}

function serve(s: Scenario) {
  readPage.mockImplementation(async () => {
    await wait(s.readMs);
    return {
      status: "ok",
      shortForm: { site: s.site, video: true },
      page: {
        title: s.caption ?? "TikTok",
        siteName: s.site,
        heroImageUrl: POSTER,
        heroAspectRatio: 9 / 16,
        video: true,
        ...(s.caption ? { content: s.caption } : { incomplete: true }),
      },
    };
  });
  streamObject.mockImplementation((call: { prompt: string }) =>
    call.prompt.startsWith("This is a short video saved")
      ? stream(s.spokenNamesAt, s.spokenPlaces, s.speechMs, {
          places: s.spokenPlaces,
          cities: ["Lisbon"],
        })
      : stream(s.captionNamesAt, s.captionPlaces, s.classifyMs, {
          title: "Lisbon eats",
          description: "Places to eat in Lisbon.",
          tags: ["food"],
          intents: [],
          cities: s.captionPlaces.length ? ["Lisbon"] : [],
          places: s.captionPlaces,
          placesVideo: s.placesVideo,
        }),
  );
  safeFetch.mockImplementation(async () => {
    await wait(s.posterMs);
    return {
      ok: true,
      finalUrl: POSTER,
      status: 200,
      contentType: "image/png",
      bytes: PNG_1080_BY_1920,
    };
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (!String(input).startsWith("https://treg.to/")) {
        return new Response("{}", { status: 404 });
      }
      await waitUnlessAborted(s.transcriptMs, init?.signal ?? undefined);
      tregAnswered += 1;
      const body =
        s.site === "TikTok"
          ? {
              success: true,
              transcript: "In Lisbon go to Santelmo and Antiga.",
            }
          : {
              success: true,
              transcripts: [{ text: "In Lisbon go to Antiga." }],
            };
      return new Response(JSON.stringify(body), { status: 200 });
    }),
  );
}

async function measure(s: Scenario, configure?: () => void) {
  serve(s);
  configure?.();
  const t = newConvexTest();
  const userId = await t.run((ctx) => insertConsentingUser(ctx));
  const runId = "latency-run";
  const { itemId, operationId } = await t.run(async (ctx) => {
    const id = await ctx.db.insert("items", {
      userId,
      type: "link",
      url: URLS[s.site],
      status: "processing",
      processingRunId: runId,
      processingStartedAt: Date.now(),
      tags: [],
      searchText: "",
    });
    const operationId = await ctx.db.insert("itemOperations", {
      userId,
      itemId: id,
      operationId: "share:latency",
      kind: "link",
      status: "complete",
      updatedAt: Date.now(),
    });
    return { itemId: id, operationId };
  });
  const progress = () =>
    t.run(async (ctx) => {
      const operation = await ctx.db.get(operationId);
      return await readShareProgress(
        ctx,
        userId,
        itemId,
        operation?.sharePreview,
      );
    });
  const started = Date.now();
  let settled = false;
  const run = t
    .action(internal.ai.processItem, { itemId, runId, previewShare: true })
    .finally(() => {
      settled = true;
    });
  let firstName: number | undefined;
  let ready: number | undefined;
  for (let i = 0; i < 500 && (!settled || ready === undefined); i++) {
    await settle();
    const now = await progress();
    const at = Date.now() - started;
    if (firstName === undefined && (now?.previewNames?.length ?? 0) > 0) {
      firstName = at;
    }
    if (ready === undefined && now?.status === "ready") {
      ready = at;
      firstName ??= (now.places?.length ?? 0) > 0 ? at : undefined;
    }
    if (vi.getTimerCount() > 0) await vi.advanceTimersToNextTimerAsync();
  }
  await run;
  const item = await t.run((ctx) => ctx.db.get(itemId));
  return { firstName, ready, item };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.stubEnv("POSTHOG_PROJECT_TOKEN", "");
  vi.stubEnv("TREG_API_KEY", "unit-test-only");
  vi.stubEnv("VIDEO_TRANSCRIPTS_ENABLED", "true");
  vi.stubEnv("MONID_ENABLED", "false");
  generateObject.mockReset();
  streamObject.mockReset();
  readPage.mockReset();
  safeFetch.mockReset();
  afterMonidStep.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each(SCENARIOS)(
  "reports simulated share latency: $name",
  async (scenario) => {
    const { firstName, ready, item } = await measure(scenario);
    if (process.env.SHARE_LATENCY_REPORT) {
      console.log(
        JSON.stringify({
          scenario: scenario.name,
          firstNameMs: firstName,
          readyMs: ready,
        }),
      );
    }
    expect(item?.status).toBe("ready");
    expect(item?.places).toEqual([
      ...scenario.captionPlaces,
      ...scenario.spokenPlaces.filter(
        (p) => !scenario.captionPlaces.includes(p),
      ),
    ]);
    expect(item?.storageId).toBeDefined();
    expect(item?.aspectRatio).toBe(9 / 16);
    expect(firstName).toBeDefined();
    expect(ready).toBeDefined();
  },
);

async function shareOf(s: Scenario) {
  serve(s);
  const t = newConvexTest();
  const userId = await t.run((ctx) => insertConsentingUser(ctx));
  const itemId = await t.run((ctx) =>
    ctx.db.insert("items", {
      userId,
      type: "link",
      url: URLS[s.site],
      status: "processing",
      processingRunId: "run",
      processingStartedAt: Date.now(),
      tags: [],
      searchText: "",
    }),
  );
  return { t, itemId };
}

async function drive<T>(work: Promise<T>): Promise<T> {
  let done = false;
  const tracked = work.finally(() => {
    done = true;
  });
  for (let i = 0; i < 500 && !done; i++) {
    await settle();
    if (!done && vi.getTimerCount() > 0)
      await vi.advanceTimersToNextTimerAsync();
  }
  return await tracked;
}

function processShare(
  t: ReturnType<typeof newConvexTest>,
  itemId: Id<"items">,
) {
  return t.action(internal.ai.processItem, {
    itemId,
    runId: "run",
    previewShare: true,
  });
}

async function run(t: ReturnType<typeof newConvexTest>, itemId: Id<"items">) {
  await drive(processShare(t, itemId));
  return await t.run((ctx) => ctx.db.get(itemId));
}

const TRANSCRIPT_BURST = 50;
const REEL = SCENARIOS[0]!;
const SPOKEN_TIKTOK = SCENARIOS[1]!;

const POST_PAGE_MS = 2400;
const EMBED_URL = `${URLS.Instagram}embed/captioned/`;

async function serveInstagram(
  embedMs: number,
  embed: { brokenMedia?: boolean; truncated?: boolean; caption?: string } = {},
  postPage: { ok: boolean } = { ok: true },
) {
  const { readPage: realReadPage } =
    await vi.importActual<typeof import("./model/pageRead")>(
      "./model/pageRead",
    );
  const requested: string[] = [];
  const configure = () => {
    readPage.mockImplementation(realReadPage);
    const servePoster = safeFetch.getMockImplementation()!;
    safeFetch.mockImplementation(async (url: string, options: unknown) => {
      requested.push(url);
      if (url === POSTER) return await servePoster(url, options);
      const isEmbed = url === EMBED_URL;
      await wait(isEmbed ? embedMs : POST_PAGE_MS);
      if (!isEmbed && !postPage.ok) {
        return { ok: false, code: "http_error", status: 429 };
      }
      const html = isEmbed
        ? `<div class="Caption">${embed.caption ?? REEL.caption}<div class="CaptionComments"></div></div><img class="EmbeddedMediaImage" src="${POSTER}">${embed.brokenMedia ? '<div class="EmbedBrokenMedia"></div>' : ""}`
        : `<meta property="og:title" content="Sample"><meta property="og:image" content="${POSTER}">`;
      return {
        ok: true,
        status: 200,
        contentType: "text/html",
        finalUrl: url,
        bytes: new TextEncoder().encode(html),
        ...(isEmbed && embed.truncated ? { truncated: true } : {}),
      };
    });
  };
  return { configure, requested };
}

it.each([
  { kind: "complete", embedMs: 400, embed: {}, startsAt: 400 },
  {
    kind: "truncated",
    embedMs: 400,
    embed: { truncated: true },
    startsAt: POST_PAGE_MS,
  },
  {
    kind: "broken",
    embedMs: 400,
    embed: { brokenMedia: true },
    startsAt: POST_PAGE_MS,
  },
  { kind: "late", embedMs: 3000, embed: {}, startsAt: 3000 },
])(
  "reads a Reel once and names its places as soon as a $kind caption allows",
  async ({ embedMs, embed, startsAt }) => {
    const { configure, requested } = await serveInstagram(embedMs, embed);
    const { firstName, item } = await measure(REEL, configure);
    expect(firstName).toBe(startsAt + REEL.captionNamesAt[0]!);
    expect(streamObject).toHaveBeenCalledOnce();
    expect(streamObject.mock.calls[0]![0].prompt).toContain(REEL.caption);
    expect(generateObject).not.toHaveBeenCalled();
    expect(requested.sort()).toEqual(
      [URLS.Instagram, EMBED_URL, POSTER].sort(),
    );
    expect(item).toMatchObject({
      status: "ready",
      places: REEL.captionPlaces,
      content: REEL.caption,
      siteName: "Instagram",
    });
    expect(item?.storageId).toBeDefined();
  },
);

it("keeps an early Reel reading when Instagram then refuses the post page", async () => {
  const { configure } = await serveInstagram(400, {}, { ok: false });
  const { firstName, item } = await measure(REEL, configure);
  expect(firstName).toBe(400 + REEL.captionNamesAt[0]!);
  expect(streamObject).toHaveBeenCalledOnce();
  expect(item).toMatchObject({ status: "ready", places: REEL.captionPlaces });
  expect(item?.storageId).toBeDefined();
});

it("waits for the post page when nobody is watching a share", async () => {
  const { t, itemId } = await shareOf(REEL);
  const { configure } = await serveInstagram(400);
  configure();
  generateObject.mockImplementation(async () => ({
    object: await streamObject({ prompt: "" }).object,
  }));
  const started = Date.now();
  let classifiedAt = 0;
  const serveStream = streamObject.getMockImplementation()!;
  streamObject.mockImplementation((call: { prompt: string }) => {
    classifiedAt = Date.now() - started;
    return serveStream(call);
  });
  await drive(t.action(internal.ai.processItem, { itemId, runId: "run" }));
  expect(classifiedAt).toBe(POST_PAGE_MS);
  expect(generateObject).toHaveBeenCalledOnce();
});

it.each([
  { when: "before the caption arrives", declineAt: 200, sent: 0 },
  { when: "while the post page loads", declineAt: 1000, sent: 1 },
])(
  "keeps no AI reading of a Reel when AI is declined $when",
  async ({ declineAt, sent }) => {
    const { t, itemId } = await shareOf(REEL);
    const { configure } = await serveInstagram(400);
    configure();
    const declined = wait(declineAt).then(() =>
      t.run(async (ctx) => {
        const item = await ctx.db.get(itemId);
        await setTestConsent(ctx, item!.userId, "declined");
      }),
    );
    const item = await run(t, itemId);
    await declined;
    expect(streamObject).toHaveBeenCalledTimes(sent);
    expect(generateObject).not.toHaveBeenCalled();
    expect(item?.places ?? []).toEqual([]);
  },
);

it("saves the page alone when AI is declined and the early Reel reading then fails", async () => {
  const { t, itemId } = await shareOf(REEL);
  const { configure } = await serveInstagram(400);
  configure();
  failModelAfter(1000);
  const declined = wait(1000).then(() =>
    t.run(async (ctx) => {
      const item = await ctx.db.get(itemId);
      await setTestConsent(ctx, item!.userId, "declined");
    }),
  );
  const item = await run(t, itemId);
  await declined;
  expect(streamObject).toHaveBeenCalledOnce();
  expect(generateObject).not.toHaveBeenCalled();
  expect(item).toMatchObject({ status: "ready", content: REEL.caption });
  expect(item?.places ?? []).toEqual([]);
  expect(item?.storageId).toBeDefined();
});

it("fails once and leaves no poster when an early Reel reading fails", async () => {
  const { t, itemId } = await shareOf(REEL);
  const { configure } = await serveInstagram(400);
  configure();
  failModelAfter(100);
  await drive(processShare(t, itemId).catch(() => {}));
  expect(streamObject).toHaveBeenCalledOnce();
  expect(generateObject).not.toHaveBeenCalled();
  expect((await t.run((ctx) => ctx.db.get(itemId)))?.status).toBe("failed");
  expect(
    await t.run((ctx) => ctx.db.system.query("_storage").collect()),
  ).toEqual([]);
});

it("deletes the poster it stored while the model ran when the model then fails", async () => {
  const { t, itemId } = await shareOf(REEL);
  streamObject.mockImplementation(() => {
    const failed = wait(REEL.classifyMs).then(() => {
      throw new Error("model down");
    });
    failed.catch(() => {});
    return {
      partialObjectStream: (async function* () {
        await failed.catch(() => {});
      })(),
      object: failed,
    };
  });
  await drive(processShare(t, itemId).catch(() => {}));
  const item = await t.run((ctx) => ctx.db.get(itemId));
  const blobs = await t.run((ctx) => ctx.db.system.query("_storage").collect());
  expect(safeFetch).toHaveBeenCalledWith(POSTER, expect.anything());
  expect(item?.status).toBe("failed");
  expect(item?.storageId).toBeUndefined();
  expect(blobs).toEqual([]);
});

it("asks for a caption-less video's transcript while the model is still reading it", async () => {
  const { t, itemId } = await shareOf(SPOKEN_TIKTOK);
  const treg: number[] = [];
  const classify: number[] = [];
  const fetchMock = vi.mocked(globalThis.fetch);
  const serveTranscript = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (input, init) => {
    treg.push(Date.now());
    return await serveTranscript(input, init);
  });
  const serveStream = streamObject.getMockImplementation()!;
  streamObject.mockImplementation((call: { prompt: string }) => {
    const reply = serveStream(call);
    if (!call.prompt.startsWith("This is a short video saved")) {
      void reply.object.then(() => classify.push(Date.now()));
    }
    return reply;
  });
  const item = await run(t, itemId);
  expect(treg).toHaveLength(1);
  expect(treg[0]).toBeLessThan(classify[0]!);
  expect(item).toMatchObject({
    status: "ready",
    places: ["Santelmo", "Antiga"],
    placesHeard: true,
  });
});

function failModelAfter(ms: number) {
  streamObject.mockImplementation(() => {
    const failed =
      ms === 0
        ? Promise.reject(new Error("model down"))
        : wait(ms).then(() => {
            throw new Error("model down");
          });
    failed.catch(() => {});
    return {
      partialObjectStream: (async function* () {
        await failed.catch(() => {});
      })(),
      object: failed,
    };
  });
}

async function failedRun(s: Scenario, modelFailsAfterMs: number) {
  const { t, itemId } = await shareOf(s);
  failModelAfter(modelFailsAfterMs);
  tregAnswered = 0;
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  let failedAt: number | undefined;
  const started = Date.now();
  await drive(
    processShare(t, itemId)
      .catch(() => {})
      .finally(() => {
        failedAt = Date.now() - started;
      }),
  );
  errors.mockRestore();
  const item = await t.run((ctx) => ctx.db.get(itemId));
  return { t, item, failedAt: failedAt! };
}

it("cancels an early transcript read when the model call fails", async () => {
  const { item, failedAt } = await failedRun(SPOKEN_TIKTOK, 1000);
  if (process.env.SHARE_LATENCY_REPORT) {
    console.log(
      JSON.stringify({ scenario: "model fails 1s in", failedMs: failedAt }),
    );
  }
  expect(item?.status).toBe("failed");
  expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  expect(tregAnswered).toBe(0);
  expect(failedAt).toBeLessThan(
    SPOKEN_TIKTOK.readMs + SPOKEN_TIKTOK.transcriptMs,
  );
});

it("spends no transcript read on a model call that fails before the claim", async () => {
  const { t, item } = await failedRun(SPOKEN_TIKTOK, 0);
  expect(item?.status).toBe("failed");
  expect(globalThis.fetch).not.toHaveBeenCalled();
  await expectTranscriptQuotaFull(t, item!._id);
});

it("fails a save and lets it be retried while its cover is still downloading", async () => {
  const slowCover = { ...REEL, posterMs: 10_000 };
  const { t, itemId } = await shareOf(slowCover);
  failModelAfter(1000);
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  let ended = false;
  const firstRun = processShare(t, itemId)
    .catch(() => {})
    .finally(() => {
      ended = true;
    });
  await settle();
  await vi.advanceTimersByTimeAsync(slowCover.readMs);
  await settle();
  await vi.advanceTimersByTimeAsync(1000);
  await settle();
  const item = await t.run((ctx) => ctx.db.get(itemId));
  expect(item?.status).toBe("failed");
  expect(ended).toBe(false);
  await t.run((ctx) =>
    ctx.db.insert("subscriptions", {
      userId: item!.userId,
      status: "pro",
      expiresAt: Date.now() + 60_000,
      updatedAt: Date.now(),
    }),
  );
  const retried = await t
    .withIdentity({ subject: `${item!.userId}|test-session` })
    .mutation(api.items.reprocessItem, { id: itemId });
  expect(retried).toBe(true);
  await drive(firstRun);
  expect(safeFetch).toHaveBeenCalledWith(POSTER, expect.anything());
  await drive(t.finishAllScheduledFunctions(() => {}));
  const blobs = await t.run((ctx) => ctx.db.system.query("_storage").collect());
  expect(blobs).toEqual([]);
  errors.mockRestore();
});

it("settles a rate-limited caption-less video without reading its transcript", async () => {
  const { t, itemId } = await shareOf(SPOKEN_TIKTOK);
  await t.run(async (ctx) => {
    const item = await ctx.db.get(itemId);
    await rateLimiter.limit(ctx, "videoTranscript", {
      key: item!.userId,
      count: TRANSCRIPT_BURST,
    });
  });
  await drive(processShare(t, itemId));
  expect(globalThis.fetch).not.toHaveBeenCalled();
  expect(speechCalls()).toHaveLength(0);
  expect(await t.run((ctx) => ctx.db.get(itemId))).toMatchObject({
    status: "ready",
    enrichment: "partial",
    stepFailed: true,
  });
});

it("sends no transcript request early for an account that declined AI", async () => {
  const { t, itemId } = await shareOf(SPOKEN_TIKTOK);
  await t.run(async (ctx) => {
    const item = await ctx.db.get(itemId);
    await setTestConsent(ctx, item!.userId, "declined");
  });
  await drive(processShare(t, itemId));
  expect(globalThis.fetch).not.toHaveBeenCalled();
  expect((await t.run((ctx) => ctx.db.get(itemId)))?.status).toBe("ready");
});

it("finishes the reel when the poster download fails", async () => {
  const { t, itemId } = await shareOf(REEL);
  safeFetch.mockResolvedValue({ ok: false, code: "http_error", status: 503 });
  const item = await run(t, itemId);
  expect(item).toMatchObject({ status: "ready", aspectRatio: 9 / 16 });
});

const PLACES_VIDEO = SCENARIOS[2]!;
const SPEECH_PROMPT = "This is a short video saved";

function whenClassifying(during: () => Promise<unknown>) {
  const serveStream = streamObject.getMockImplementation()!;
  streamObject.mockImplementation((call: { prompt: string }) => {
    if (!call.prompt.startsWith(SPEECH_PROMPT)) void during();
    return serveStream(call);
  });
}

const speechCalls = () =>
  streamObject.mock.calls.filter(([call]) =>
    (call as { prompt: string }).prompt.startsWith(SPEECH_PROMPT),
  );

it("deletes the poster stored while the model ran when a newer run took the save over", async () => {
  const { t, itemId } = await shareOf(REEL);
  whenClassifying(() =>
    t.run((ctx) => ctx.db.patch(itemId, { processingRunId: "newer" })),
  );
  const item = await run(t, itemId);
  const blobs = await t.run((ctx) => ctx.db.system.query("_storage").collect());
  expect(safeFetch).toHaveBeenCalledWith(POSTER, expect.anything());
  expect(item).toMatchObject({
    status: "processing",
    processingRunId: "newer",
  });
  expect(item?.storageId).toBeUndefined();
  expect(blobs).toEqual([]);
});

it("settles a save whose early transcript read failed as partial", async () => {
  const { t, itemId } = await shareOf(SPOKEN_TIKTOK);
  vi.mocked(globalThis.fetch).mockResolvedValue(
    new Response("down", { status: 503 }),
  );
  const item = await run(t, itemId);
  expect(speechCalls()).toHaveLength(0);
  expect(item).toMatchObject({
    status: "ready",
    enrichment: "partial",
    stepFailed: true,
  });
});

it("reads no transcript while the video transcript switch is off", async () => {
  vi.stubEnv("VIDEO_TRANSCRIPTS_ENABLED", "false");
  const { t, itemId } = await shareOf(SPOKEN_TIKTOK);
  await drive(processShare(t, itemId));
  expect(globalThis.fetch).not.toHaveBeenCalled();
  expect((await t.run((ctx) => ctx.db.get(itemId)))?.status).toBe("ready");
});

it("asks for a captioned places video's transcript only after the model answers", async () => {
  const { t, itemId } = await shareOf(PLACES_VIDEO);
  const treg: number[] = [];
  const classified: number[] = [];
  const fetchMock = vi.mocked(globalThis.fetch);
  const serveTranscript = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (input, init) => {
    treg.push(Date.now());
    return await serveTranscript(input, init);
  });
  const serveStream = streamObject.getMockImplementation()!;
  streamObject.mockImplementation((call: { prompt: string }) => {
    const reply = serveStream(call);
    if (!call.prompt.startsWith(SPEECH_PROMPT)) {
      void reply.object.then(() => classified.push(Date.now()));
    }
    return reply;
  });
  await drive(processShare(t, itemId));
  expect(treg).toHaveLength(1);
  expect(treg[0]).toBeGreaterThanOrEqual(classified[0]!);
});

it("sends no early transcript to the model once the account declines mid-read", async () => {
  const quickTranscript = { ...SPOKEN_TIKTOK, transcriptMs: 500 };
  const { t, itemId } = await shareOf(quickTranscript);
  whenClassifying(async () => {
    await wait(quickTranscript.transcriptMs + 500);
    await t.run(async (ctx) => {
      const item = await ctx.db.get(itemId);
      await setTestConsent(ctx, item!.userId, "declined");
    });
  });
  await drive(processShare(t, itemId));
  expect(speechCalls()).toHaveLength(0);
  const item = await t.run((ctx) => ctx.db.get(itemId));
  expect(item?.status).toBe("ready");
  expect(item?.places ?? []).toEqual([]);
});

function reshapePage(
  change: (page: Record<string, unknown>) => Record<string, unknown>,
) {
  const read = readPage.getMockImplementation()!;
  readPage.mockImplementation(async (...args: unknown[]) => {
    const result = await read(...args);
    return { ...result, page: change(result.page) };
  });
}

const refusedPageReel = ({
  description: _description,
  video: _video,
  ...page
}: Record<string, unknown>) => page;

async function shareShaped(
  s: Scenario,
  change: Parameters<typeof reshapePage>[0],
) {
  const { t, itemId } = await shareOf(s);
  reshapePage(change);
  return { t, itemId };
}

async function useUpTranscriptReads(
  t: ReturnType<typeof newConvexTest>,
  itemId: Id<"items">,
) {
  await t.run(async (ctx) => {
    const item = await ctx.db.get(itemId);
    await rateLimiter.limit(ctx, "videoTranscript", {
      key: item!.userId,
      count: TRANSCRIPT_BURST,
    });
  });
}

const answerTreg = (status: number) =>
  vi.mocked(globalThis.fetch).mockResolvedValue(new Response("", { status }));

it("reads a places Reel's speech when its post page was refused but the embed had the caption", async () => {
  const { t, itemId } = await shareShaped(PLACES_VIDEO, refusedPageReel);
  const item = await run(t, itemId);
  expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  expect(speechCalls()).toHaveLength(1);
  expect(item).toMatchObject({
    status: "ready",
    places: ["Santelmo", "Antiga"],
    placesHeard: true,
  });
  expect(item?.enrichment).toBeUndefined();
  expect(item?.stepFailed).toBeUndefined();
});

it.each([
  ["the transcript read fails", () => answerTreg(503)],
  ["the transcript read times out", () => answerTreg(504)],
])(
  "keeps a refused-page places Reel partial when %s",
  async (_case, failTreg) => {
    const { t, itemId } = await shareShaped(PLACES_VIDEO, refusedPageReel);
    failTreg();
    const item = await run(t, itemId);
    expect(item).toMatchObject({
      status: "ready",
      enrichment: "partial",
      stepFailed: true,
      places: ["Santelmo"],
    });
  },
);

it("keeps a refused-page places Reel partial when its transcript reads are used up", async () => {
  const { t, itemId } = await shareShaped(PLACES_VIDEO, refusedPageReel);
  await useUpTranscriptReads(t, itemId);
  const item = await run(t, itemId);
  expect(globalThis.fetch).not.toHaveBeenCalled();
  expect(item).toMatchObject({ enrichment: "partial", stepFailed: true });
});

it("settles a refused-page places Reel like a fully read one when transcripts are switched off", async () => {
  vi.stubEnv("VIDEO_TRANSCRIPTS_ENABLED", "false");
  const refused = await shareShaped(PLACES_VIDEO, refusedPageReel);
  const refusedItem = await run(refused.t, refused.itemId);
  const loaded = await shareOf(PLACES_VIDEO);
  const loadedItem = await run(loaded.t, loaded.itemId);
  expect(globalThis.fetch).not.toHaveBeenCalled();
  expect(refusedItem?.enrichment).toBe(loadedItem?.enrichment);
  expect(refusedItem?.stepFailed).toBe(loadedItem?.stepFailed);
  expect(refusedItem?.places).toEqual(["Santelmo"]);
});

it("keeps a Reel with a truncated or ambiguous caption partial even after its speech is read", async () => {
  const { t, itemId } = await shareShaped(PLACES_VIDEO, (page) => ({
    ...refusedPageReel(page),
    incomplete: true,
  }));
  const item = await run(t, itemId);
  expect(speechCalls()).toHaveLength(1);
  expect(item).toMatchObject({
    enrichment: "partial",
    places: ["Santelmo", "Antiga"],
  });
});

it("keeps a caption-less TikTok partial even when its speech names the places", async () => {
  const { t, itemId } = await shareOf(SPOKEN_TIKTOK);
  const item = await run(t, itemId);
  expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  expect(item).toMatchObject({
    status: "ready",
    enrichment: "partial",
    places: ["Santelmo", "Antiga"],
    placesHeard: true,
  });
});

it("keeps a caption-less TikTok partial when Treg answers 404 for its transcript", async () => {
  const { t, itemId } = await shareOf(SPOKEN_TIKTOK);
  answerTreg(404);
  const item = await run(t, itemId);
  expect(speechCalls()).toHaveLength(0);
  expect(item).toMatchObject({ status: "ready", enrichment: "partial" });
  expect(item?.enrichment).not.toBe("no_article");
});

it.each([
  ["the transcript read fails", (_t: unknown, _id: unknown) => answerTreg(503)],
  [
    "its transcript reads are used up",
    (t: ReturnType<typeof newConvexTest>, id: Id<"items">) =>
      useUpTranscriptReads(t, id),
  ],
])("keeps a caption-less TikTok partial when %s", async (_case, block) => {
  const { t, itemId } = await shareOf(SPOKEN_TIKTOK);
  await block(t, itemId);
  const item = await run(t, itemId);
  expect(item).toMatchObject({
    status: "ready",
    enrichment: "partial",
    stepFailed: true,
  });
  expect(item?.places ?? []).toEqual([]);
});

async function expectTranscriptQuotaFull(
  t: ReturnType<typeof newConvexTest>,
  itemId: Id<"items">,
) {
  await t.run(async (ctx) => {
    const { userId } = (await ctx.db.get(itemId))!;
    const person = await rateLimiter.getValue(ctx, "videoTranscript", {
      key: userId,
    });
    const everyone = await rateLimiter.getValue(ctx, "videoTranscriptGlobal");
    expect(person.value).toBeGreaterThanOrEqual(person.config.capacity!);
    expect(person.value).toBeLessThan(person.config.capacity! + 0.5);
    expect(everyone.value).toBeGreaterThanOrEqual(everyone.config.capacity!);
    expect(everyone.value).toBeLessThan(everyone.config.capacity! + 0.5);
  });
}

function switchMonid(on: boolean) {
  vi.stubEnv("MONID_API_KEY", "unit-test-only");
  vi.stubEnv("MONID_ENABLED", String(on));
}

it.each([
  ["Monid", true],
  ["Treg", false],
])(
  "gives back the transcript quota when the model fails during the claim before %s",
  async (_name, monid) => {
    switchMonid(monid);
    const { t, itemId } = await shareOf(SPOKEN_TIKTOK);
    let failModel = () => {};
    const model = new Promise<never>((_resolve, reject) => {
      failModel = () => reject(new Error("model down"));
    });
    model.catch(() => {});
    streamObject.mockImplementation(() => ({
      partialObjectStream: (async function* () {
        await model.catch(() => {});
      })(),
      object: model,
    }));
    const limit = rateLimiter.limit.bind(rateLimiter);
    let claimed = false;
    const spy = vi
      .spyOn(rateLimiter, "limit")
      .mockImplementation(async (...args) => {
        const result = await limit(...args);
        if (args[1] === "videoTranscriptGlobal" && !claimed) {
          claimed = true;
          failModel();
          await settle();
        }
        return result;
      });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await drive(processShare(t, itemId).catch(() => {}));
      expect(claimed).toBe(true);
      expect(globalThis.fetch).not.toHaveBeenCalled();
      expect((await t.run((ctx) => ctx.db.get(itemId)))?.status).toBe("failed");
      await expectTranscriptQuotaFull(t, itemId);
    } finally {
      spy.mockRestore();
      errors.mockRestore();
    }
  },
);

it("stops an early Monid read when the model fails, and keeps its quota spent", async () => {
  switchMonid(true);
  const { t, itemId } = await shareOf(SPOKEN_TIKTOK);
  failModelAfter(1000);
  vi.mocked(globalThis.fetch).mockImplementation(async (_url, init) => {
    await waitUnlessAborted(8000, init?.signal ?? undefined);
    return new Response("{}", { status: 404 });
  });
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const started = Date.now();
  await drive(processShare(t, itemId).catch(() => {}));
  errors.mockRestore();
  expect(Date.now() - started).toBeLessThan(SPOKEN_TIKTOK.readMs + 8000);
  expect(
    vi.mocked(globalThis.fetch).mock.calls.map(([url]) => String(url)),
  ).toEqual(["https://api.monid.ai/v1/run"]);
  await t.run(async (ctx) => {
    const item = (await ctx.db.get(itemId))!;
    expect(item.status).toBe("failed");
    const person = await rateLimiter.getValue(ctx, "videoTranscript", {
      key: item.userId,
    });
    const everyone = await rateLimiter.getValue(ctx, "videoTranscriptGlobal");
    expect(person.value).toBe(person.config.capacity! - 1);
    expect(everyone.value).toBe(everyone.config.capacity! - 1);
  });
});

it.each([
  ["a TikTok while Monid is off", "TikTok", false],
  ["a Reel, which Monid cannot read", "Instagram", true],
] as const)(
  "gives back the quota when AI is declined just before Treg is asked for %s",
  async (_case, site, monid) => {
    switchMonid(monid);
    const { t, itemId } = await shareOf({ ...SPOKEN_TIKTOK, site });
    afterMonidStep.mockImplementation(() =>
      t.run(async (ctx) => {
        const item = await ctx.db.get(itemId);
        await setTestConsent(ctx, item!.userId, "declined");
      }),
    );
    await run(t, itemId);
    expect(afterMonidStep).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    await expectTranscriptQuotaFull(t, itemId);
  },
);

it("rechecks consent when quota is granted before sending the video URL", async () => {
  const { t, itemId } = await shareOf(SPOKEN_TIKTOK);
  const limit = rateLimiter.limit.bind(rateLimiter);
  let declined = false;
  const spy = vi
    .spyOn(rateLimiter, "limit")
    .mockImplementation(async (...args) => {
      const result = await limit(...args);
      if (args[1] === "videoTranscriptGlobal") {
        await t.run(async (ctx) => {
          const item = await ctx.db.get(itemId);
          await setTestConsent(ctx, item!.userId, "declined");
        });
        declined = true;
      }
      return result;
    });
  try {
    await drive(processShare(t, itemId));
    expect(declined).toBe(true);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    await expectTranscriptQuotaFull(t, itemId);
  } finally {
    spy.mockRestore();
  }
});
