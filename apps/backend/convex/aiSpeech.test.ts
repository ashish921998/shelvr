// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "@convex/_generated/api";
import type { Doc, Id } from "@convex/_generated/dataModel";
import type { MutationCtx } from "@convex/_generated/server";
import { rateLimiter } from "./model/rateLimiter";
import {
  newConvexTest,
  insertConsentingUser,
  setTestConsent,
} from "./test.setup";

const safeFetch = vi.hoisted(() => vi.fn());
const generateObject = vi.hoisted(() => vi.fn());

vi.mock("ai", async (original) => ({
  ...(await original<typeof import("ai")>()),
  generateObject,
}));

vi.mock("./model/safeFetch", async (original) => ({
  ...(await original<typeof import("./model/safeFetch")>()),
  safeFetch,
}));

const TIKTOK = "https://www.tiktok.com/@cook/video/7350000000000000000";
const SPOKEN = ["Casa Pasta"];

const fetchMock = vi.fn();

function serveTikTok() {
  safeFetch.mockImplementation(async (url: string) =>
    url.startsWith("https://www.tiktok.com/oembed?")
      ? {
          ok: true,
          finalUrl: url,
          status: 200,
          contentType: "application/json",
          bytes: new TextEncoder().encode(
            JSON.stringify({
              title: "Best creamy pasta ever 🍝",
              author_unique_id: "cook",
              embed_product_id: "7350000000000000000",
            }),
          ),
        }
      : { ok: false, code: "http_error", status: 599 },
  );
}

function serveEmptyOEmbed() {
  safeFetch.mockResolvedValue({
    ok: true,
    finalUrl: TIKTOK,
    status: 200,
    contentType: "application/json",
    bytes: new TextEncoder().encode("{}"),
  });
}

function model(placesVideo: boolean, spoken: string[] = SPOKEN) {
  generateObject.mockImplementation(async (call: { prompt?: string }) =>
    call.prompt?.startsWith("This is a short video saved")
      ? { object: { places: spoken, cities: [] } }
      : {
          object: {
            title: "Creamy pasta",
            description: "Where to eat creamy pasta.",
            tags: ["pasta"],
            spaceNames: [],
            intents: [],
            placesVideo,
          },
        },
  );
}

function transcript(text: string) {
  fetchMock.mockImplementation(
    async () =>
      new Response(JSON.stringify({ success: true, transcript: text }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
  );
}

async function tiktok(
  t: ReturnType<typeof newConvexTest>,
  owner?: Id<"users">,
) {
  const userId = owner ?? (await t.run((ctx) => insertConsentingUser(ctx)));
  return await t.run((ctx) =>
    ctx.db.insert("items", {
      userId,
      type: "link",
      url: TIKTOK,
      status: "processing",
      processingRunId: "run-1",
      processingStartedAt: Date.now(),
      tags: [],
      searchText: "",
    }),
  );
}

async function process(
  t: ReturnType<typeof newConvexTest>,
  owner?: Id<"users">,
) {
  const itemId = await tiktok(t, owner);
  await t.action(internal.ai.processItem, { itemId, runId: "run-1" });
  return await t.run((ctx) => ctx.db.get(itemId));
}

beforeEach(() => {
  vi.stubEnv("POSTHOG_PROJECT_TOKEN", "");
  vi.stubEnv("TREG_API_KEY", "unit-test-only");
  vi.stubEnv("VIDEO_TRANSCRIPTS_ENABLED", "true");
  vi.stubEnv("MONID_ENABLED", "false");
  safeFetch.mockReset();
  generateObject.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  serveTikTok();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("processItem reading a video's speech", () => {
  it("asks whether a short video is about places", async () => {
    model(true);
    transcript("Butter and cream.");
    await process(newConvexTest());
    const schema = generateObject.mock.calls[0][0].schema as {
      shape: Record<string, unknown>;
    };
    expect(Object.keys(schema.shape)).toContain("placesVideo");
  });

  it.each([
    ["the switch is off", "VIDEO_TRANSCRIPTS_ENABLED", "false"],
    ["no key is set", "TREG_API_KEY", ""],
  ])("reads no speech while %s", async (_name, key, value) => {
    vi.stubEnv(key, value);
    model(true);
    const item = await process(newConvexTest());

    expect(item?.places ?? []).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(item?.enrichment).toBeUndefined();
    expect(item?.stepFailed).toBeUndefined();
  });

  it("keeps the save ready when the speech names no place", async () => {
    model(true, []);
    transcript("La la la, summer song lyrics.");
    const item = await process(newConvexTest());

    expect(item?.status).toBe("ready");
    expect(item?.places ?? []).toEqual([]);
    expect(item?.enrichment).toBeUndefined();
    expect(item?.stepFailed).toBeUndefined();
  });

  it.each([
    ["Treg has no transcript", () => new Response("", { status: 404 })],
    [
      "the transcript is empty",
      () =>
        new Response(JSON.stringify({ success: true, transcript: "" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    ],
  ])("settles the save whole when %s", async (_name, reply) => {
    model(true);
    fetchMock.mockImplementation(async () => reply());
    const item = await process(newConvexTest());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(item?.status).toBe("ready");
    expect(item?.enrichment).toBeUndefined();
    expect(item?.stepFailed).toBeUndefined();
  });

  describe("with Monid switched on", () => {
    const hosts = () =>
      fetchMock.mock.calls.map(([url]) => new URL(String(url)).hostname);
    const monidMiss = () =>
      new Response(JSON.stringify({ status: "COMPLETED", output: null }), {
        status: 404,
      });
    const monidHit = () =>
      new Response(
        JSON.stringify({
          status: "COMPLETED",
          output: { text: "Get the creamy pasta at Casa Pasta." },
        }),
      );
    const tregHit = () =>
      new Response(
        JSON.stringify({ success: true, transcript: "Butter and cream." }),
      );

    beforeEach(() => {
      vi.stubEnv("MONID_API_KEY", "unit-test-only");
      vi.stubEnv("MONID_ENABLED", "true");
      model(true);
    });

    it("reads the places from Monid's transcript alone", async () => {
      fetchMock.mockImplementation(async () => monidHit());
      const item = await process(newConvexTest());

      expect(item).toMatchObject({ status: "ready", places: SPOKEN });
      expect(hosts()).toEqual(["api.monid.ai"]);
      expect(generateObject.mock.calls[1][0].prompt).toContain(
        "Get the creamy pasta at Casa Pasta.",
      );
    });

    it("reads the places from Treg when Monid finds nothing", async () => {
      fetchMock.mockImplementation(async (url: string) =>
        url.startsWith("https://api.monid.ai/") ? monidMiss() : tregHit(),
      );
      const item = await process(newConvexTest());

      expect(item).toMatchObject({ status: "ready", places: SPOKEN });
      expect(hosts()).toEqual(["api.monid.ai", "treg.to"]);
      expect(item?.stepFailed).toBeUndefined();
    });

    async function processDecliningDuringMonid(reply: () => Response) {
      const t = newConvexTest();
      const itemId = await tiktok(t);
      fetchMock.mockImplementation(async () => {
        await t.run(async (ctx) => {
          const item = await ctx.db.get(itemId);
          await setTestConsent(ctx, item!.userId, "declined");
        });
        return reply();
      });
      await t.action(internal.ai.processItem, { itemId, runId: "run-1" });
    }

    it.each([
      ["finds nothing", monidMiss],
      ["has the transcript", monidHit],
    ])(
      "sends nothing more once AI is declined while Monid %s",
      async (_name, reply) => {
        await processDecliningDuringMonid(reply);

        expect(hosts()).toEqual(["api.monid.ai"]);
        expect(generateObject).toHaveBeenCalledTimes(1);
      },
    );

    it("sends nothing more once AI is declined during Monid's caption read", async () => {
      serveEmptyOEmbed();
      await processDecliningDuringMonid(monidMiss);

      expect(hosts()).toEqual(["api.monid.ai"]);
      expect(generateObject).not.toHaveBeenCalled();
    });

    it("spends one claim on a caption that falls back to Treg", async () => {
      serveEmptyOEmbed();
      model(false);
      fetchMock.mockImplementation(async (url: string) =>
        url.startsWith("https://api.monid.ai/")
          ? monidMiss()
          : new Response(
              JSON.stringify({
                success: true,
                aweme_detail: { desc: "Pasta" },
              }),
            ),
      );
      const t = newConvexTest();
      const itemId = await tiktok(t);
      await t.action(internal.ai.processItem, { itemId, runId: "run-1" });

      expect(hosts()).toEqual(["api.monid.ai", "treg.to"]);
      const left = await t.run((ctx) =>
        rateLimiter.limit(ctx, "videoTranscriptGlobal", { count: 199 }),
      );
      expect(left.ok).toBe(true);
    });

    it("sends nothing to either service while transcripts are off", async () => {
      vi.stubEnv("VIDEO_TRANSCRIPTS_ENABLED", "false");
      await process(newConvexTest());

      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  const withdrawals: [
    string,
    (ctx: MutationCtx, item: Doc<"items">) => Promise<unknown>,
  ][] = [
    [
      "AI is declined",
      (ctx, item) => setTestConsent(ctx, item.userId, "declined"),
    ],
    [
      "account deletion starts",
      (ctx, item) =>
        ctx.db.patch(item.userId as Id<"users">, { deleting: true }),
    ],
    ["the save is deleted", (ctx, item) => ctx.db.delete(item._id)],
  ];

  describe.each(
    withdrawals.flatMap(([name, withdraw]) => [
      { name, withdraw, provider: "Monid", monid: "true" },
      { name, withdraw, provider: "Treg", monid: "false" },
    ]),
  )("when $name during the claim before $provider", ({ withdraw, monid }) => {
    async function processWithdrawingDuringClaim() {
      vi.stubEnv("MONID_API_KEY", "unit-test-only");
      vi.stubEnv("MONID_ENABLED", monid);
      model(true);
      const t = newConvexTest();
      const itemId = await tiktok(t);
      const { userId } = (await t.run((ctx) => ctx.db.get(itemId)))!;
      const limit = rateLimiter.limit.bind(rateLimiter);
      let withdrawn = false;
      const claim = vi
        .spyOn(rateLimiter, "limit")
        .mockImplementation(async (ctx, name, ...options) => {
          const claimed = await limit(ctx, name, ...options);
          if (name === "videoTranscriptGlobal" && !withdrawn) {
            withdrawn = true;
            await t.run(async (run) => {
              const item = await run.db.get(itemId);
              await withdraw(run, item!);
            });
          }
          return claimed;
        });
      await t.action(internal.ai.processItem, { itemId, runId: "run-1" });
      const claims = claim.mock.calls.map(([, name]) => name);
      claim.mockRestore();
      return { claims, userId, t };
    }

    async function expectNothingSpent(
      t: ReturnType<typeof newConvexTest>,
      userId: string,
      name: "videoTranscript" | "tikTokCaption",
    ) {
      await t.run(async (ctx) => {
        const person = await rateLimiter.getValue(ctx, name, { key: userId });
        const everyone = await rateLimiter.getValue(
          ctx,
          "videoTranscriptGlobal",
        );
        expect(person.value).toBeCloseTo(person.config.capacity!, 0);
        expect(everyone.value).toBeCloseTo(everyone.config.capacity!, 0);
      });
    }

    it("sends no transcript request", async () => {
      const { claims, userId, t } = await processWithdrawingDuringClaim();
      expect(claims).toContain("videoTranscript");
      expect(fetchMock).not.toHaveBeenCalled();
      await expectNothingSpent(t, userId, "videoTranscript");
    });

    it("sends no caption request", async () => {
      serveEmptyOEmbed();
      const { claims, userId, t } = await processWithdrawingDuringClaim();
      expect(claims).toContain("tikTokCaption");
      expect(fetchMock).not.toHaveBeenCalled();
      await expectNothingSpent(t, userId, "tikTokCaption");
    });
  });

  it("settles the save whole for an account that declined AI", async () => {
    model(true);
    transcript("Butter and cream.");
    const t = newConvexTest();
    const itemId = await tiktok(t);
    await t.run(async (ctx) => {
      const item = await ctx.db.get(itemId);
      await setTestConsent(ctx, item!.userId, "declined");
    });
    await t.action(internal.ai.processItem, { itemId, runId: "run-1" });
    const item = await t.run((ctx) => ctx.db.get(itemId));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(item?.status).toBe("ready");
    expect(item?.enrichment).toBeUndefined();
    expect(item?.stepFailed).toBeUndefined();
  });

  it("keeps the save ready when Treg fails", async () => {
    model(true);
    fetchMock.mockRejectedValue(new TypeError("network"));
    const item = await process(newConvexTest());

    expect(item?.status).toBe("ready");
    expect(item?.places ?? []).toEqual([]);
    expect(generateObject).toHaveBeenCalledTimes(1);
    expect(item).toMatchObject({ enrichment: "partial", stepFailed: true });
  });

  it("keeps the save ready when the speech call fails", async () => {
    model(true);
    transcript("Butter and cream.");
    generateObject.mockImplementation(async (call: { prompt?: string }) => {
      if (call.prompt?.startsWith("This is a short video saved")) {
        throw new Error("provider down");
      }
      return {
        object: {
          title: "Creamy pasta",
          description: "Where to eat creamy pasta.",
          tags: [],
          spaceNames: [],
          intents: [],
          placesVideo: true,
        },
      };
    });
    const item = await process(newConvexTest());

    expect(item?.status).toBe("ready");
    expect(item?.places ?? []).toEqual([]);
    expect(item).toMatchObject({ enrichment: "partial", stepFailed: true });
  });

  it("asks for a short link's transcript by the video it resolved to", async () => {
    model(true);
    transcript("Butter and cream.");
    const t = newConvexTest();
    const userId = await t.run((ctx) => insertConsentingUser(ctx));
    const itemId = await t.run((ctx) =>
      ctx.db.insert("items", {
        userId,
        type: "link",
        url: "https://vm.tiktok.com/ZMabc123/",
        status: "processing",
        processingRunId: "run-1",
        processingStartedAt: Date.now(),
        tags: [],
        searchText: "",
      }),
    );
    await t.action(internal.ai.processItem, { itemId, runId: "run-1" });

    const url = new URL(fetchMock.mock.calls[0][0] as string);
    expect(url.searchParams.get("url")).toBe(TIKTOK);
  });

  it("keeps the save ready when the transcript claim throws", async () => {
    model(true);
    const t = newConvexTest();
    const userId = await t.run((ctx) => insertConsentingUser(ctx));
    const itemId = await t.run((ctx) =>
      ctx.db.insert("items", {
        userId,
        type: "link",
        url: TIKTOK,
        status: "processing",
        processingRunId: "run-1",
        processingStartedAt: Date.now(),
        tags: [],
        searchText: "",
      }),
    );
    const { rateLimiter } = await import("./model/rateLimiter");
    const limit = vi
      .spyOn(rateLimiter, "limit")
      .mockRejectedValue(new Error("contention"));
    await t.action(internal.ai.processItem, { itemId, runId: "run-1" });
    limit.mockRestore();

    const item = await t.run((ctx) => ctx.db.get(itemId));
    expect(item?.status).toBe("ready");
    expect(item?.places ?? []).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(item).toMatchObject({ enrichment: "partial", stepFailed: true });
  });

  it("stops fetching transcripts for one user past the daily burst", async () => {
    model(true);
    transcript("Butter and cream.");
    const t = newConvexTest();
    const userId = await t.run((ctx) => insertConsentingUser(ctx));
    let itemId;
    for (let i = 0; i < 51; i++) {
      itemId = await t.run((ctx) =>
        ctx.db.insert("items", {
          userId,
          type: "link",
          url: TIKTOK,
          status: "processing",
          processingRunId: "run-1",
          processingStartedAt: Date.now(),
          tags: [],
          searchText: "",
        }),
      );
      await t.action(internal.ai.processItem, { itemId, runId: "run-1" });
    }
    expect(fetchMock).toHaveBeenCalledTimes(50);
    const limited = await t.run((ctx) => ctx.db.get(itemId!));
    expect(limited).toMatchObject({ enrichment: "partial", stepFailed: true });
  });

  describe.each([
    ["transcript", "videoTranscript", () => model(true)],
    [
      "caption",
      "tikTokCaption",
      () => {
        serveEmptyOEmbed();
        model(false);
      },
    ],
  ] as const)("when a limit refuses a %s read", (_name, limit, serve) => {
    async function tokensLeft(
      t: ReturnType<typeof newConvexTest>,
      userId: Id<"users">,
    ) {
      return await t.run(
        async (ctx) =>
          (await rateLimiter.getValue(ctx, limit, { key: userId })).value,
      );
    }

    async function processAfterSpending(personal: number, global: number) {
      serve();
      const t = newConvexTest();
      const userId = await t.run((ctx) => insertConsentingUser(ctx));
      await t.run(async (ctx) => {
        await rateLimiter.limit(ctx, limit, { key: userId, count: personal });
        await rateLimiter.limit(ctx, "videoTranscriptGlobal", {
          count: global,
        });
      });
      const before = await tokensLeft(t, userId);
      await process(t, userId);
      return { before, after: await tokensLeft(t, userId) };
    }

    it("gives the person's token back when everyone's limit is used up", async () => {
      const { before, after } = await processAfterSpending(3, 200);

      expect(fetchMock).not.toHaveBeenCalled();
      expect(after).toBeCloseTo(before, 1);
    });

    it("keeps the save when giving the token back fails", async () => {
      serve();
      const t = newConvexTest();
      const userId = await t.run((ctx) => insertConsentingUser(ctx));
      await t.run((ctx) =>
        rateLimiter.limit(ctx, "videoTranscriptGlobal", { count: 200 }),
      );
      const real = rateLimiter.limit.bind(rateLimiter);
      let failures = 0;
      const spy = vi
        .spyOn(rateLimiter, "limit")
        .mockImplementation(async (ctx, name, ...options) => {
          if ((options[0]?.count ?? 1) < 0) {
            failures += 1;
            throw new Error("write failed");
          }
          return await real(ctx, name, ...options);
        });
      try {
        const item = await process(t, userId);
        expect(failures).toBeGreaterThan(0);
        expect(fetchMock).not.toHaveBeenCalled();
        expect(item).toMatchObject({ status: "ready", enrichment: "partial" });
      } finally {
        spy.mockRestore();
      }
    });

    it("gives nothing back when the person's own limit is used up", async () => {
      const burst = { videoTranscript: 50, tikTokCaption: 25 }[limit];
      const { before, after } = await processAfterSpending(burst, 1);

      expect(before).toBeCloseTo(0, 1);
      expect(after).toBeCloseTo(0, 1);
    });
  });
});

function placesModel(
  spoken: string[] | Error,
  video: {
    caption?: string[];
    cities?: string[];
    spokenCities?: string[];
    placesVideo?: boolean;
    captionLocations?: { name: string; location: string }[];
    spokenLocations?: { name: string; location: string }[];
    captionCuisines?: { name: string; cuisine: string }[];
    spokenCuisines?: { name: string; cuisine: string }[];
  } = {},
) {
  generateObject.mockImplementation(async (call: { prompt?: string }) => {
    if (call.prompt?.startsWith("This is a short video saved")) {
      if (spoken instanceof Error) throw spoken;
      return {
        object: {
          places: spoken,
          cities: video.spokenCities ?? [],
          placeLocations: video.spokenLocations,
          placeCuisines: video.spokenCuisines,
        },
      };
    }
    return {
      object: {
        title: "Lisbon eats",
        description: "Where to eat in Lisbon.",
        tags: ["lisbon"],
        spaceNames: [],
        intents: [],
        cities: video.cities ?? [],
        places: video.caption ?? [],
        placeLocations: video.captionLocations,
        placeCuisines: video.captionCuisines,
        placesVideo: video.placesVideo ?? true,
      },
    };
  });
}

function speechPlacesPrompt(): string | undefined {
  const call = generateObject.mock.calls.find(([options]) =>
    (options as { prompt?: string }).prompt?.startsWith(
      "This is a short video saved",
    ),
  );
  return (call?.[0] as { prompt?: string } | undefined)?.prompt;
}

describe("processItem places from a video's speech", () => {
  it("retains caption and spoken branch clues through settlement and reruns", async () => {
    placesModel(["Carette", "Cafe"], {
      caption: ["Carette"],
      cities: ["Paris"],
      captionLocations: [{ name: "Carette", location: "Place du Trocadéro" }],
      spokenLocations: [{ name: "Cafe", location: "Rue Royale" }],
    });
    transcript("Carette at Place du Trocadéro, and Cafe on Rue Royale.");
    const t = newConvexTest();
    const item = await process(t);
    expect(item?.placeLocations).toEqual([
      { name: "Carette", location: "Place du Trocadéro" },
      { name: "Cafe", location: "Rue Royale" },
    ]);
    if (!item) throw new Error("Missing test save");
    expect(
      await t.query(internal.items.getItemInternal, { itemId: item._id }),
    ).toHaveProperty("placeLocations", item.placeLocations);
    placesModel([], { caption: ["Carette"], cities: ["Paris"] });
    await t.run((ctx) =>
      ctx.db.patch(item._id, {
        status: "processing",
        processingRunId: "run-2",
      }),
    );
    await t.action(internal.ai.processItem, {
      itemId: item._id,
      runId: "run-2",
    });
    expect(
      (await t.run((ctx) => ctx.db.get(item._id)))?.placeLocations,
    ).toEqual(item.placeLocations);
  });
  it("tries speech when TikTok has no caption to classify", async () => {
    serveEmptyOEmbed();
    placesModel(["Santelmo"], { placesVideo: false, spokenCities: ["Lisbon"] });
    transcript("In Lisbon, try Santelmo.");
    const item = await process(newConvexTest());
    expect(item).toMatchObject({
      places: ["Santelmo"],
      cities: ["Lisbon"],
      placesHeard: true,
    });
  });
  describe("when oEmbed gives a TikTok no caption", () => {
    const LISBON = "5 restaurants in Lisbon: Antiga, Santelmo";

    function serveTregPost() {
      fetchMock.mockImplementation(
        async () =>
          new Response(
            JSON.stringify({ success: true, aweme_detail: { desc: LISBON } }),
            { status: 200 },
          ),
      );
    }

    function classifyPrompt(): string | undefined {
      return (
        generateObject.mock.calls[0]?.[0] as { prompt?: string } | undefined
      )?.prompt;
    }

    it("classifies the caption Treg reads", async () => {
      serveEmptyOEmbed();
      serveTregPost();
      placesModel([], {
        caption: ["Antiga", "Santelmo"],
        cities: ["Lisbon"],
        placesVideo: false,
      });
      const item = await process(newConvexTest());

      expect(classifyPrompt()).toContain(LISBON);
      expect(item).toMatchObject({
        status: "ready",
        places: ["Antiga", "Santelmo"],
        cities: ["Lisbon"],
      });
      expect(item?.enrichment).toBeUndefined();
    });

    it("sends nothing to Treg for an account that declined AI", async () => {
      serveEmptyOEmbed();
      serveTregPost();
      placesModel([], { placesVideo: false });
      const t = newConvexTest();
      const itemId = await tiktok(t);
      await t.run(async (ctx) => {
        const item = await ctx.db.get(itemId);
        await setTestConsent(ctx, item!.userId, "declined");
      });
      await t.action(internal.ai.processItem, { itemId, runId: "run-1" });

      expect(fetchMock).not.toHaveBeenCalled();
      const unspent = await t.run((ctx) =>
        rateLimiter.limit(ctx, "videoTranscriptGlobal", { count: 200 }),
      );
      expect(unspent.ok).toBe(true);
    });
  });

  it("adds the places a travel video says out loud to the caption's", async () => {
    placesModel(["Santelmo", "antiga", "Intenso"], { caption: ["Antiga"] });
    transcript("First up, Antiga. Next up is Santelmo. Then we have Intenso.");
    const item = await process(newConvexTest());

    expect(item).toMatchObject({
      status: "ready",
      places: ["Antiga", "Santelmo", "Intenso"],
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(speechPlacesPrompt()).toContain("Best creamy pasta ever");
    expect(speechPlacesPrompt()).toContain("Next up is Santelmo");
  });

  it("takes the cities from speech only when the caption names none", async () => {
    placesModel(["Santelmo"], { spokenCities: ["Lisbon"] });
    transcript("Santelmo in Lisbon.");
    expect((await process(newConvexTest()))?.cities).toEqual(["Lisbon"]);

    placesModel(["Santelmo"], { cities: ["Porto"], spokenCities: ["Lisbon"] });
    expect((await process(newConvexTest()))?.cities).toEqual(["Porto"]);

    transcript("Santelmo in Lisbon.");
    placesModel(["Santelmo"], {
      cities: ["Unknown"],
      spokenCities: ["Lisbon"],
    });
    expect((await process(newConvexTest()))?.cities).toEqual(["Lisbon"]);
  });

  it("lets the caption's cuisine win over the speech's for the same place", async () => {
    placesModel(["Antiga", "Santelmo"], {
      caption: ["Antiga"],
      captionCuisines: [{ name: "Antiga", cuisine: "burger" }],
      spokenCuisines: [
        { name: "Antiga", cuisine: "tacos" },
        { name: "Santelmo", cuisine: "sushi" },
      ],
    });
    transcript("Antiga, then Santelmo.");
    const item = await process(newConvexTest());

    expect(item?.placeCuisines).toEqual([
      { name: "Antiga", cuisine: "burger" },
      { name: "Santelmo", cuisine: "sushi" },
    ]);
  });

  it("keeps the caption's places when the speech call fails", async () => {
    placesModel(new Error("provider down"), { caption: ["Antiga"] });
    transcript("Santelmo.");
    const item = await process(newConvexTest());

    expect(item).toMatchObject({
      status: "ready",
      places: ["Antiga"],
      enrichment: "partial",
      stepFailed: true,
    });
  });

  it("reads no speech for a video that names no places", async () => {
    placesModel(["Santelmo"], { caption: ["Antiga"], placesVideo: false });
    const item = await process(newConvexTest());

    expect(item?.places).toEqual(["Antiga"]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("hears a places video after the same person saves fifty cooking videos", async () => {
    const t = newConvexTest();
    const owner = await t.run((ctx) => insertConsentingUser(ctx));
    transcript("Try Santelmo.");
    placesModel([], { placesVideo: false });
    for (let i = 0; i < 50; i++) await process(t, owner);
    expect(fetchMock).not.toHaveBeenCalled();

    placesModel(["Santelmo"]);
    expect((await process(t, owner))?.places).toContain("Santelmo");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reads no speech while the switch is off", async () => {
    vi.stubEnv("VIDEO_TRANSCRIPTS_ENABLED", "false");
    placesModel(["Santelmo"], { caption: ["Antiga"] });
    const item = await process(newConvexTest());

    expect(item?.places).toEqual(["Antiga"]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(item?.enrichment).toBeUndefined();
    expect(item?.stepFailed).toBeUndefined();
  });

  it("keeps the city of a save with no places when a rerun names none", async () => {
    const t = newConvexTest();
    placesModel([], { caption: [], cities: ["Lisbon"], placesVideo: false });
    const first = await process(t);
    expect(first?.cities).toEqual(["Lisbon"]);
    expect(first?.places ?? []).toEqual([]);

    placesModel([], { caption: [], placesVideo: false });
    await t.run((ctx) =>
      ctx.db.patch(first!._id, {
        status: "processing",
        processingRunId: "run-2",
      }),
    );
    await t.action(internal.ai.processItem, {
      itemId: first!._id,
      runId: "run-2",
    });

    const item = await t.run((ctx) => ctx.db.get(first!._id));
    expect(item?.cities).toEqual(["Lisbon"]);
  });

  it("stores an empty city list on a first run that names none", async () => {
    placesModel([], { caption: [], placesVideo: false });

    expect((await process(newConvexTest()))?.cities).toEqual([]);
  });

  describe("on a rerun of a save whose speech was read", () => {
    async function rerun(
      prepare: () => void,
      firstRun: Parameters<typeof placesModel>[1] = {},
    ) {
      const t = newConvexTest();
      placesModel(["Santelmo", "Intenso"], {
        caption: ["Antiga"],
        ...firstRun,
      });
      transcript("Antiga, then Santelmo, then Intenso.");
      const first = await process(t);
      expect(first?.places).toEqual(["Antiga", "Santelmo", "Intenso"]);
      fetchMock.mockReset();
      generateObject.mockReset();
      prepare();
      await t.run((ctx) =>
        ctx.db.patch(first!._id, {
          status: "processing",
          processingRunId: "run-2",
          processingStartedAt: Date.now(),
        }),
      );
      await t.action(internal.ai.processItem, {
        itemId: first!._id,
        runId: "run-2",
      });
      return await t.run((ctx) => ctx.db.get(first!._id));
    }

    it("keeps the spoken places without reading the transcript again", async () => {
      const item = await rerun(() =>
        placesModel(["Santelmo"], { caption: ["Antiga"] }),
      );

      expect(item?.places).toEqual(["Antiga", "Santelmo", "Intenso"]);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(speechPlacesPrompt()).toBeUndefined();
    });

    it("keeps the spoken places while the switch is off", async () => {
      const item = await rerun(() => {
        vi.stubEnv("VIDEO_TRANSCRIPTS_ENABLED", "false");
        placesModel(["Santelmo"], { caption: ["Antiga"] });
      });

      expect(item?.places).toEqual(["Antiga", "Santelmo", "Intenso"]);
    });

    it("keeps the city it heard when this run names none", async () => {
      const item = await rerun(() => placesModel([], { caption: [] }), {
        spokenCities: ["Lisbon"],
      });

      expect(item?.cities).toEqual(["Lisbon"]);
    });

    it("takes the city this run names over the stored one", async () => {
      const item = await rerun(
        () => placesModel([], { caption: ["Antiga"], cities: ["Porto"] }),
        { spokenCities: ["Lisbon"] },
      );

      expect(item?.cities).toEqual(["Porto"]);
    });

    it("drops the cuisines an earlier run gave when this run gives none", async () => {
      const item = await rerun(() => placesModel([], { caption: ["Antiga"] }), {
        captionCuisines: [{ name: "Antiga", cuisine: "burger" }],
        spokenCuisines: [{ name: "Santelmo", cuisine: "tacos" }],
      });

      expect(item?.places).toEqual(["Antiga", "Santelmo", "Intenso"]);
      expect(item?.placeCuisines).toEqual([]);
    });

    it("takes the cuisine this run gives over the stored one", async () => {
      const item = await rerun(
        () =>
          placesModel([], {
            caption: ["Antiga"],
            captionCuisines: [{ name: "Antiga", cuisine: "steak" }],
          }),
        { captionCuisines: [{ name: "Antiga", cuisine: "sushi" }] },
      );

      expect(item?.placeCuisines).toEqual([
        { name: "Antiga", cuisine: "steak" },
      ]);
    });

    it("keeps the stored cuisines when the rerun's read fails", async () => {
      const t = newConvexTest();
      placesModel(["Santelmo"], {
        caption: ["Antiga"],
        captionCuisines: [{ name: "Antiga", cuisine: "burger" }],
      });
      transcript("Antiga, then Santelmo.");
      const first = await process(t);
      generateObject.mockReset();
      generateObject.mockRejectedValue(new Error("provider down"));
      await t.run((ctx) =>
        ctx.db.patch(first!._id, {
          status: "processing",
          processingRunId: "run-2",
        }),
      );
      await t
        .action(internal.ai.processItem, { itemId: first!._id, runId: "run-2" })
        .catch(() => undefined);
      const item = await t.run((ctx) => ctx.db.get(first!._id));

      expect(item?.placeCuisines).toEqual([
        { name: "Antiga", cuisine: "burger" },
      ]);
    });

    it("keeps the failed step when a rerun reads no caption and the speech fails again", async () => {
      const t = newConvexTest();
      placesModel(["Santelmo"], { caption: ["Antiga"] });
      fetchMock.mockRejectedValue(new TypeError("network"));
      const first = await process(t);
      expect(first).toMatchObject({ enrichment: "partial", stepFailed: true });

      safeFetch.mockImplementation(async (url: string) =>
        url.startsWith("https://www.tiktok.com/oembed?")
          ? {
              ok: true,
              finalUrl: url,
              status: 200,
              contentType: "application/json",
              bytes: new TextEncoder().encode(
                JSON.stringify({ embed_product_id: "7350000000000000000" }),
              ),
            }
          : { ok: false, code: "http_error", status: 599 },
      );
      await t.run((ctx) =>
        ctx.db.patch(first!._id, {
          status: "processing",
          processingRunId: "run-2",
        }),
      );
      await t.action(internal.ai.processItem, {
        itemId: first!._id,
        runId: "run-2",
      });
      const item = await t.run((ctx) => ctx.db.get(first!._id));

      expect(item).toMatchObject({ enrichment: "partial", stepFailed: true });
    });

    it("keeps the stored cuisines when the speech fails again on a rerun", async () => {
      const t = newConvexTest();
      placesModel(["Santelmo"], {
        caption: ["Antiga"],
        captionCuisines: [{ name: "Antiga", cuisine: "burger" }],
      });
      fetchMock.mockRejectedValue(new TypeError("network"));
      const first = await process(t);
      expect(first?.placeCuisines).toEqual([
        { name: "Antiga", cuisine: "burger" },
      ]);

      placesModel(["Santelmo"], { caption: ["Antiga"] });
      await t.run((ctx) =>
        ctx.db.patch(first!._id, {
          status: "processing",
          processingRunId: "run-2",
        }),
      );
      await t.action(internal.ai.processItem, {
        itemId: first!._id,
        runId: "run-2",
      });
      const item = await t.run((ctx) => ctx.db.get(first!._id));

      expect(item).toMatchObject({ enrichment: "partial", stepFailed: true });
      expect(item?.placeCuisines).toEqual([
        { name: "Antiga", cuisine: "burger" },
      ]);
    });

    it("reads the speech again when the first read failed", async () => {
      const t = newConvexTest();
      placesModel(["Santelmo"], { caption: ["Antiga"] });
      fetchMock.mockRejectedValue(new TypeError("network"));
      const first = await process(t);
      expect(first?.places).toEqual(["Antiga"]);
      expect(first?.placesHeard).toBeUndefined();
      expect(first).toMatchObject({ enrichment: "partial", stepFailed: true });

      placesModel(["Santelmo"], { caption: [] });
      transcript("Antiga, then Santelmo.");
      await t.run((ctx) =>
        ctx.db.patch(first!._id, {
          status: "processing",
          processingRunId: "run-2",
        }),
      );
      await t.action(internal.ai.processItem, {
        itemId: first!._id,
        runId: "run-2",
      });
      const item = await t.run((ctx) => ctx.db.get(first!._id));

      expect(item).toMatchObject({
        places: ["Santelmo", "Antiga"],
        placesHeard: true,
      });
      expect(item?.enrichment).toBeUndefined();
      expect(item?.stepFailed).toBeUndefined();
    });
  });
});

const SHORT = "https://www.youtube.com/shorts/bjVIDXPP7Uk";

function serveShort(title: string) {
  safeFetch.mockImplementation(async (url: string) =>
    url.startsWith("https://www.youtube.com/oembed?")
      ? {
          ok: true,
          finalUrl: url,
          status: 200,
          contentType: "application/json",
          bytes: new TextEncoder().encode(
            JSON.stringify({ title, author_name: "eats" }),
          ),
        }
      : { ok: false, code: "http_error", status: 599 },
  );
}

function shortTranscript(lines: string[]) {
  fetchMock.mockImplementation(
    async () =>
      new Response(
        JSON.stringify({
          success: true,
          transcript: lines.map((text) => ({ text })),
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
  );
}

async function processShort(
  t: ReturnType<typeof newConvexTest>,
  runId: string,
  itemId?: Id<"items">,
) {
  const id =
    itemId ??
    (await t.run(async (ctx) =>
      ctx.db.insert("items", {
        userId: await insertConsentingUser(ctx),
        type: "link",
        url: SHORT,
        status: "processing",
        processingRunId: runId,
        processingStartedAt: Date.now(),
        tags: [],
        searchText: "",
      }),
    ));
  if (itemId) {
    await t.run((ctx) =>
      ctx.db.patch(id, { status: "processing", processingRunId: runId }),
    );
  }
  await t.action(internal.ai.processItem, { itemId: id, runId });
  return (await t.run((ctx) => ctx.db.get(id)))!;
}

describe("processItem places from a YouTube Short's speech", () => {
  it("adds the places a Short says out loud", async () => {
    serveShort("3 spots in Lisbon");
    placesModel(["Santelmo", "Antiga"]);
    shortTranscript(["First, Santelmo.", "Then Antiga."]);
    const item = await processShort(newConvexTest(), "run-1");

    expect(item).toMatchObject({
      status: "ready",
      places: ["Santelmo", "Antiga"],
    });
    const url = new URL(fetchMock.mock.calls[0][0] as string);
    expect(url.pathname).toBe(
      "/call/scrapecreators.x.v1-youtube-video-transcript",
    );
    expect(speechPlacesPrompt()).toContain("First, Santelmo. Then Antiga.");
  });

  it("listens to a Short whose title alone names no places", async () => {
    serveShort("Come with me!");
    placesModel(["Lucali", "Di Fara"], { placesVideo: false });
    shortTranscript(["Lucali first.", "Then Di Fara."]);
    const item = await processShort(newConvexTest(), "run-1");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(item).toMatchObject({
      status: "ready",
      places: ["Lucali", "Di Fara"],
      placesHeard: true,
    });
  });

  it("keeps a failed transcript retryable while the switch is off", async () => {
    const t = newConvexTest();
    serveShort("Come with me!");
    placesModel(["Lucali"], { placesVideo: false });
    fetchMock.mockResolvedValue(new Response("", { status: 503 }));
    const first = await processShort(t, "run-1");
    expect(first).toMatchObject({ enrichment: "partial", stepFailed: true });

    vi.stubEnv("VIDEO_TRANSCRIPTS_ENABLED", "false");
    fetchMock.mockClear();
    const off = await processShort(t, "run-2", first._id);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(off).toMatchObject({ enrichment: "partial", stepFailed: true });

    vi.stubEnv("VIDEO_TRANSCRIPTS_ENABLED", "true");
    shortTranscript(["Lucali, the best pie in Brooklyn."]);
    const item = await processShort(t, "run-3", first._id);
    expect(item).toMatchObject({ places: ["Lucali"], placesHeard: true });
    expect(item.enrichment).toBe("no_article");
    expect(item.stepFailed).toBeUndefined();
  });

  it("clears partial once a failed transcript is read on retry", async () => {
    const t = newConvexTest();
    serveShort("Come with me!");
    placesModel(["Lucali"], { placesVideo: false });
    fetchMock.mockResolvedValue(new Response("", { status: 503 }));
    const first = await processShort(t, "run-1");
    expect(first).toMatchObject({ enrichment: "partial", stepFailed: true });

    shortTranscript(["Lucali, the best pie in Brooklyn."]);
    const item = await processShort(t, "run-2", first._id);

    expect(item).toMatchObject({ places: ["Lucali"], placesHeard: true });
    expect(item.enrichment).toBe("no_article");
    expect(item.stepFailed).toBeUndefined();
  });
});
