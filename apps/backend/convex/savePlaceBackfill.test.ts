import {
  defineSchema,
  defineTable,
  type WithoutSystemFields,
} from "convex/server";
import { v } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { overBudget } from "./model/countScan";
import { importedPair, merge } from "./placeIdentity.test.helpers";
import { seedLisbon } from "./placeImportPreview.test.helpers";
import { named } from "./placeImports.test.helpers";
import {
  asHistory,
  backfill,
  controls,
  latestRun,
  measure,
  nextStep,
  preview,
  resume,
  runBatches,
  settleRun,
  start,
  step,
  verify,
  writes,
} from "./savePlaceBackfill.test.helpers";
import {
  allLinks,
  audit,
  linkJobs,
  linksOfSave,
  pin,
  runLinkJobs,
  savePlacesOf,
  SPOT,
  venue,
} from "./savePlaceLinks.test.helpers";
import schema from "./schema";
import {
  newConvexTest,
  patchSave,
  signedInUser,
  type TestBackend,
} from "./test.setup";

vi.mock("./model/countScan", { spy: true });

type Link = Doc<"savePlaceLinks">;

const SECRET = "Marta's birthday spot";
const brokenLatencies = defineSchema({
  ...schema.tables,
  saveLatencies: defineTable({
    stage: v.string(),
    ms: v.string(),
    measuredAt: v.number(),
  }).index("by_stage_and_measured_at", ["stage", "measuredAt"]),
}) as unknown as typeof schema;
const logs: string[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 26) });
  controls("true", "true");
  logs.length = 0;
  for (const level of ["log", "warn", "error"] as const)
    vi.spyOn(console, level).mockImplementation((line) => {
      logs.push(String(line));
    });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function breakLatencyQueue() {
  type Syscall = (op: string, args: string) => Promise<unknown>;
  const { Convex } = globalThis as unknown as {
    Convex: { asyncSyscall: object };
  };
  const { get } = Object.getOwnPropertyDescriptor(Convex, "asyncSyscall")!;
  let failed = 0;
  vi.spyOn(Convex, "asyncSyscall", "get").mockImplementation(() => {
    const syscall: Syscall = get!.call(Convex);
    return async (op: string, args: string) => {
      const isSample = op === "1.0/schedule" && args.includes('"stage"');
      if (!isSample) return await syscall(op, args);
      failed++;
      throw new Error("The queue is unavailable");
    };
  });
  return () => failed;
}

const sampleJobs = (t: TestBackend) =>
  vi.waitFor(async () => {
    const jobs = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    const states = jobs
      .filter(({ name }) => name === "savePlaceBackfill:storeLatency")
      .map(({ state }) => state.kind);
    expect(states).not.toContain("pending");
    expect(states).not.toContain("inProgress");
    return states;
  });

const tables = (t: TestBackend) =>
  t.run(async (ctx) => ({
    items: await ctx.db.query("items").collect(),
    savePlaces: await ctx.db.query("savePlaces").collect(),
    places: await ctx.db.query("places").collect(),
    refs: await ctx.db.query("placeProviderRefs").collect(),
  }));

const manySaves = (t: TestBackend, userId: Id<"users">, count: number) =>
  asHistory(async () => {
    const ids: Id<"items">[] = [];
    for (let i = 0; i < count; i++)
      ids.push(await savePlacesOf(t, userId, [pin(`Bar ${"abc"[i % 3]}`)]));
    return ids;
  });

async function mixedHistory(t: TestBackend) {
  const ana = await signedInUser(t);
  const ben = await signedInUser(t);
  const far = { lat: SPOT.lat + 0.05 };
  await venue(t, "Orchid", "I1");
  await venue(t, "Manteigaria", "I2");
  await venue(t, "Manteigaria", "I3", far);
  await venue(t, "Hidden", "I4", { status: "hidden" });
  await venue(t, "Elsewhere", "I5", { city: "Porto" });
  const saves = await asHistory(async () => ({
    many: await savePlacesOf(t, ana.userId, [
      pin("Manteigaria", "I2"),
      pin(SECRET),
      pin("Manteigaria", "I3", far),
      pin("Rua Augusta 24", "I6"),
      pin("Waiting", "I7"),
      pin("Elsewhere", "I5"),
    ]),
    shared: await savePlacesOf(t, ana.userId, [pin("Orchid", "I1")]),
    theirs: await savePlacesOf(t, ben.userId, [pin("Orchid Bar", "I1")]),
    hidden: await savePlacesOf(t, ben.userId, [pin("Hidden", "I4")]),
    names: await savePlacesOf(t, ben.userId, [], { places: ["Ramiro"] }),
    empty: await savePlacesOf(t, ben.userId, []),
    removed: await savePlacesOf(t, ben.userId, [pin("Gone", "I8")]),
    processing: await savePlacesOf(t, ben.userId, [pin("Later", "I9")], {
      status: "processing",
    }),
  }));
  vi.setSystemTime(Date.now() + 60_000);
  await t.run((ctx) =>
    ctx.db.insert("placeRemovals", {
      userId: ben.userId,
      name: "Gone",
      city: "Lisbon",
      ...SPOT,
      appleId: "I8",
    }),
  );
  return { ana, ben, saves };
}

describe("the controls", () => {
  it.each([
    ["", ""],
    ["true", ""],
    ["", "true"],
    ["true", "1"],
  ])("starts nothing with links %j and backfill %j", async (links, own) => {
    const t = newConvexTest();
    controls(links, own);
    await expect(start(t)).rejects.toThrow("must all be true");
    expect(await t.query(internal.savePlaceBackfill.status, {})).toBeNull();
  });

  it.each([
    ["true", ""],
    ["", "true"],
  ])(
    "stops without a write when links turn %j and backfill %j",
    async (links, own) => {
      const t = newConvexTest();
      const { userId } = await signedInUser(t);
      await manySaves(t, userId, 25);
      await start(t);
      await runBatches(t);
      await resume(t);
      controls(links, own);
      const before = await allLinks(t);
      expect(await runBatches(t)).toMatchObject({ pause: "switched_off" });
      expect(await allLinks(t)).toEqual(before);
      await expect(resume(t)).rejects.toThrow("must all be true");
      controls("true", "true");
      expect(await settleRun(t)).toMatchObject({ state: "finished" });
    },
  );

  it("keeps live links working while the backfill is off or paused", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await manySaves(t, userId, 12);
    await start(t);
    await runBatches(t);
    controls("true", "");
    const itemId = await savePlacesOf(t, userId, [pin("New")]);
    await runLinkJobs(t);
    expect(await linksOfSave(t, itemId)).toHaveLength(1);
  });

  it("allows one open run, and none while a link job has failed", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    const [itemId] = await manySaves(t, userId, 1);
    const jobId = await t.run((ctx) =>
      ctx.db.insert("savePlaceLinkJobs", { itemId, attempts: 5 }),
    );
    await expect(start(t)).rejects.toThrow("link job failed");
    await t.run((ctx) => ctx.db.delete(jobId));
    await start(t);
    await expect(start(t)).rejects.toThrow("already open");
    await t.mutation(internal.savePlaceBackfill.pause, {});
    await expect(start(t)).rejects.toThrow("already open");
    await t.mutation(internal.savePlaceBackfill.cancel, {});
    await expect(resume(t)).rejects.toThrow("No backfill is open");
    await start(t);
  });
});

describe("the preview", () => {
  it("writes nothing and says what the first pass will write", async () => {
    const t = newConvexTest();
    await mixedHistory(t);
    const before = await tables(t);
    const report = await preview(t);
    expect(await tables(t)).toEqual(before);
    expect(await allLinks(t)).toEqual([]);
    expect(report).toMatchObject({
      scanComplete: true,
      readiness: { ready: true, blocking: [] },
      saves: {
        saves: 8,
        eligibleSaves: 7,
        savesNotReady: 1,
        savesWithoutPlaces: 1,
        occurrences: 11,
        links_matched: 5,
        links_candidate: 1,
        links_ambiguous: 1,
        links_missing_id: 1,
        links_name_only: 1,
        links_excluded: 2,
        ambiguous_city_conflict: 1,
        excluded_address: 1,
        excluded_removed: 1,
        inserts: 11,
        unlinkedSaves: 6,
      },
    });
    const run = await backfill(t);
    expect(run.passes[0].counts).toEqual(report.saves);
  });

  it("gives the same counts for any page size, and none for a cut scan", async () => {
    const t = newConvexTest();
    await mixedHistory(t);
    const { saves } = await preview(t);
    expect((await preview(t, { pageSize: 1 })).saves).toEqual(saves);
    expect(await preview(t, { pageSize: 1, maxPages: 3 })).toMatchObject({
      scanComplete: false,
      readiness: { ready: false },
    });
  });

  it("blocks on a save whose lightweight copy is wrong", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await manySaves(t, userId, 1);
    await t.run(async (ctx) => {
      const row = await ctx.db.query("savePlaces").unique();
      await ctx.db.patch(row!._id, { places: [] });
    });
    expect((await preview(t)).readiness).toMatchObject({
      ready: false,
      blocking: ["saves.projectionStale"],
    });
    await start(t);
    expect(await runBatches(t)).toMatchObject({ pause: "difference" });
  });

  it.each([2, 24])(
    "never finishes while the lightweight copy of save %i is wrong",
    async (at) => {
      const t = newConvexTest();
      const { userId } = await signedInUser(t);
      const ids = await manySaves(t, userId, 25);
      const copy = await t.run(async (ctx) => {
        const row = (await ctx.db
          .query("savePlaces")
          .withIndex("by_item", (q) => q.eq("itemId", ids[at]))
          .unique())!;
        await ctx.db.patch(row._id, { places: [] });
        return row;
      });
      await start(t);
      for (let i = 0; i < 6; i++) {
        expect((await runBatches(t)).state).toBe("paused");
        await resume(t);
      }
      expect((await verify(t)).complete).toBe(false);
      await t.run((ctx) => ctx.db.patch(copy._id, { places: copy.places }));
      expect((await settleRun(t)).state).toBe("finished");
    },
  );
});

describe("a run", () => {
  it("stops after ten saves, then after the pass, and ends with a pass that writes nothing", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await manySaves(t, userId, 25);
    await start(t);
    expect(await runBatches(t)).toMatchObject({
      state: "paused",
      pause: "first_batch",
    });
    expect(await allLinks(t)).toHaveLength(10);
    expect((await verify(t)).complete).toBe(false);

    await resume(t);
    expect(await runBatches(t)).toMatchObject({
      state: "paused",
      pause: "pass_done",
      passes: [{ batches: 3 }],
    });
    const links = await allLinks(t);
    expect(links).toHaveLength(25);
    expect((await verify(t)).complete).toBe(false);

    vi.setSystemTime(Date.now() + 60_000);
    await resume(t, 100);
    const run = await runBatches(t);
    expect(run.state).toBe("finished");
    expect(run.passes.map(writes)).toEqual([25, 0]);
    expect(await allLinks(t)).toEqual(links);
    expect(await verify(t)).toMatchObject({
      complete: true,
      readiness: { ready: true, blocking: [] },
    });
  });

  it("links history as new saves are linked, and changes nothing else", async () => {
    const t = newConvexTest();
    const { saves } = await mixedHistory(t);
    const before = await tables(t);
    const run = await backfill(t);
    expect(run.state).toBe("finished");
    expect(await tables(t)).toEqual(before);
    const brief = async (itemId: Id<"items">) =>
      (await linksOfSave(t, itemId)).map(({ key, resolution, reason }) =>
        [key, resolution, reason].filter(Boolean).join(" "),
      );
    expect(await brief(saves.many)).toEqual([
      "manteigaria matched",
      "martasbirthdayspot missing_id",
      "manteigaria#2 matched",
      "ruaaugusta24 excluded address",
      "waiting candidate",
      "elsewhere ambiguous city_conflict",
    ]);
    const [[mine], [theirs]] = [
      await linksOfSave(t, saves.shared),
      await linksOfSave(t, saves.theirs),
    ];
    expect(mine.placeId).toBe(theirs.placeId);
    expect(mine.userId).not.toBe(theirs.userId);
    expect(await brief(saves.hidden)).toEqual(["hidden matched"]);
    expect(await brief(saves.names)).toEqual(["ramiro name_only"]);
    expect(await brief(saves.removed)).toEqual(["gone excluded removed"]);
    expect(await brief(saves.empty)).toEqual([]);
    expect(await brief(saves.processing)).toEqual([]);

    const fields = ({ _id, _creationTime, resolvedAt: _, ...rest }: Link) =>
      rest;
    const backfilled = (await allLinks(t)).map(fields);
    await t.run(async (ctx) => {
      for (const link of await ctx.db.query("savePlaceLinks").collect())
        await ctx.db.delete(link._id);
    });
    for (const itemId of Object.values(saves))
      await t.mutation(internal.savePlaceLinks.reconcile, { itemId });
    const byKey = (a: { key: string; itemId: string }) => a.itemId + a.key;
    const sorted = (rows: ReturnType<typeof fields>[]) =>
      rows.sort((a, b) => byKey(a).localeCompare(byKey(b)));
    expect(sorted((await allLinks(t)).map(fields))).toEqual(sorted(backfilled));
  });

  it("finishes with no saves at all", async () => {
    const t = newConvexTest();
    expect(await backfill(t)).toMatchObject({ state: "finished" });
    expect((await verify(t)).complete).toBe(true);
  });

  it("links a waiting place in the daily sweep once its venue is verified", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await asHistory(() => savePlacesOf(t, userId, [pin("Orchid", "I1")]));
    await backfill(t);
    expect(await allLinks(t)).toMatchObject([{ resolution: "candidate" }]);
    const placeId = await venue(t, "Orchid", "I1");
    expect((await verify(t)).readiness.blocking).toEqual([
      "saves.catalogChangedSaves",
    ]);
    await audit(t);
    expect(await allLinks(t)).toMatchObject([{ placeId }]);
    expect((await verify(t)).complete).toBe(true);
  });

  it("logs and reports counts only", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    const itemId = await asHistory(() =>
      savePlacesOf(t, userId, [pin(SECRET, "I-PRIVATE")]),
    );
    const reports = [await preview(t)];
    await backfill(t);
    const text = [
      ...logs,
      JSON.stringify([
        ...reports,
        await verify(t),
        await t.query(internal.savePlaceBackfill.status, {}),
      ]),
    ].join("\n");
    expect(text).toContain("save_place_backfill_batch");
    for (const value of [SECRET, "I-PRIVATE", String(itemId), String(userId)])
      expect(text).not.toContain(value);
  });
});

describe("the latency of ordinary saves", () => {
  const MINUTE = 60_000;
  const { savePlaceBackfill } = internal;
  const begin = (t: TestBackend) => t.mutation(savePlaceBackfill.start, {});
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

  async function resumed(count = 60, batchSize = 1) {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await manySaves(t, userId, count);
    await start(t);
    await runBatches(t);
    later(MINUTE);
    await resume(t, batchSize);
    return { t, userId };
  }

  it.each<[string, (t: TestBackend) => Promise<unknown>]>([
    ["nothing is measured", async () => {}],
    ["one sample is missing", (t) => measure(t, 1000, undefined, 19)],
    ["only processing is measured", (t) => measure(t, 1000, ["ready"])],
    ["only linking is measured", (t) => measure(t, 1000, ["linked"])],
    [
      "the samples are old",
      async (t) => {
        await measure(t, 1000);
        later(8 * 24 * 60 * MINUTE);
      },
    ],
    [
      "the samples come from the last run",
      async (t) => {
        await start(t);
        later(MINUTE);
        await measure(t, 1000);
        later(MINUTE);
        await t.mutation(savePlaceBackfill.cancel, {});
      },
    ],
  ])("has no baseline when %s, so nothing starts", async (_name, given) => {
    const t = newConvexTest();
    await given(t);
    await expect(begin(t)).rejects.toThrow("A baseline needs 20");
    expect((await t.query(savePlaceBackfill.status, {}))?.state).not.toBe(
      "running",
    );
  });

  it.each(["ready", "linked"] as const)(
    "pauses the run when %s gets slower, until an operator resumes it",
    async (stage) => {
      const { t } = await resumed();
      const before = await allLinks(t);
      const late = await nextStep(t);
      await measure(t, 2001, [stage], 20);
      later(MINUTE);
      const run = await runBatches(t);
      expect(run).toMatchObject({ state: "paused", pause: "latency" });
      expect(await allLinks(t)).toEqual(before);
      expect(await t.query(savePlaceBackfill.status, {})).toMatchObject({
        watch: { baseline: { [stage]: { p75Ms: 1000 } } },
        recentLatency: { [stage]: { samples: 20, p75Ms: 2001 } },
      });
      later(24 * 60 * MINUTE);
      await step(t, late);
      await step(t, await nextStep(t));
      expect(await latestRun(t)).toEqual(run);
      expect(await allLinks(t)).toEqual(before);
      await resume(t);
      await step(t, await nextStep(t));
      expect(await allLinks(t)).toHaveLength(before.length + 1);
    },
  );

  it("goes on while saves are no slower than the margin", async () => {
    const { t } = await resumed();
    await measure(t, 2000);
    later(MINUTE);
    await step(t, await nextStep(t));
    expect((await latestRun(t)).state).toBe("running");
  });

  it("does not judge fewer than 20 samples, and then pauses for want of them", async () => {
    const { t } = await resumed();
    await measure(t, MINUTE, undefined, 19);
    later(MINUTE);
    expect(await runBatches(t)).toMatchObject({
      state: "paused",
      pause: "latency_unknown",
    });
    expect(await allLinks(t)).toHaveLength(20);
  });

  it("pauses when one stage stops being measured", async () => {
    const { t } = await resumed();
    await measure(t, 1000, ["linked"]);
    later(MINUTE);
    expect(await runBatches(t)).toMatchObject({ pause: "latency_unknown" });
  });

  it("goes on for as long as each window is measured", async () => {
    const { t } = await resumed();
    for (let i = 0; i < 25; i++) {
      if (i % 5 === 0) {
        await measure(t, 1000);
        later(MINUTE);
      }
      await step(t, await nextStep(t));
    }
    expect((await latestRun(t)).state).toBe("running");
    expect(await allLinks(t)).toHaveLength(35);
  });

  it("measures a processed link and its first link job, as numbers only", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    const samples = () =>
      t.run((ctx) => ctx.db.query("saveLatencies").collect());
    const process = async (type: "link" | "note") => {
      const itemId = await savePlacesOf(t, userId, [pin(SECRET, "I-PRIVATE")], {
        type,
        status: "processing",
        processingStartedAt: Date.now(),
      });
      await runLinkJobs(t);
      later(4000);
      await t.mutation(internal.items.finalizeItem, { itemId, reading: {} });
      later(700);
      await runLinkJobs(t);
      const linkedAt = Date.now();
      await sampleJobs(t);
      return linkedAt;
    };
    controls("true", "");
    await process("link");
    expect(await samples()).toEqual([]);
    controls("true", "true");
    const known = (await samples()).length;
    const linkedAt = await process("link");
    expect(
      (await samples())
        .slice(known)
        .map(({ _id, _creationTime, ...fields }) => fields),
    ).toEqual(
      expect.arrayContaining([
        { stage: "ready", ms: 4000, measuredAt: linkedAt - 700 },
        { stage: "linked", ms: 700, measuredAt: linkedAt },
      ]),
    );
    const ready = async () =>
      (await samples()).filter(({ stage }) => stage === "ready").length;
    expect(await ready()).toBe(1);
    await process("note");
    expect(await ready()).toBe(1);
  });

  it.each<[string, "ready" | "linked", boolean]>([
    ["a processed save when its sample cannot be stored", "ready", false],
    ["a processed save when its sample cannot be queued", "ready", true],
    ["a save's links when their sample cannot be stored", "linked", false],
    ["a save's links when their sample cannot be queued", "linked", true],
  ])("keeps %s", async (_name, stage, isQueueBroken) => {
    const t = newConvexTest(isQueueBroken ? {} : { schema: brokenLatencies });
    const { userId } = await signedInUser(t);
    const isReady = stage === "ready";
    const itemId = await savePlacesOf(t, userId, [pin("Orchid", "I1")], {
      status: isReady ? "processing" : "ready",
    });
    const queued = isQueueBroken ? breakLatencyQueue() : () => 0;
    if (isReady)
      await t.mutation(internal.items.finalizeItem, {
        itemId,
        reading: { title: "Done" },
      });
    else await runLinkJobs(t);
    const jobs = await sampleJobs(t);
    expect(await t.run((ctx) => ctx.db.get(itemId))).toMatchObject({
      status: "ready",
      ...(isReady ? { title: "Done" } : {}),
    });
    if (!isReady) {
      expect(await linksOfSave(t, itemId)).toHaveLength(1);
      expect(await linkJobs(t)).toEqual([]);
    }
    expect(queued() > 0).toBe(isQueueBroken);
    expect(new Set(jobs)).toEqual(new Set(isQueueBroken ? [] : ["failed"]));
    expect(
      await t.run((ctx) => ctx.db.query("saveLatencies").collect()),
    ).toEqual([]);
    expect(logs.join()).not.toContain(itemId);
  });

  it("pauses a run whose saves go on while their samples are lost", async () => {
    const { t, userId } = await resumed();
    const queued = breakLatencyQueue();
    for (let i = 0; i < 25; i++)
      await savePlacesOf(t, userId, [pin("Orchid", "I1")]);
    await runLinkJobs(t);
    later(MINUTE);
    expect(await linkJobs(t)).toEqual([]);
    expect(queued()).toBe(25);
    expect(await runBatches(t)).toMatchObject({ pause: "latency_unknown" });
  });

  it("counts a sample when it was measured, however late it is stored", async () => {
    const { t } = await resumed();
    const store = async (measuredAt: number) => {
      for (const stage of ["ready", "linked"] as const)
        for (let i = 0; i < 20; i++)
          await t.mutation(savePlaceBackfill.storeLatency, {
            stage,
            ms: 9000,
            measuredAt,
          });
    };
    const ofLastRun = Date.now() - 1;
    later(MINUTE);
    await store(ofLastRun);
    later(MINUTE);
    expect(await t.query(savePlaceBackfill.status, {})).toMatchObject({
      recentLatency: { ready: { samples: 0 }, linked: { samples: 0 } },
    });
    await t.mutation(savePlaceBackfill.cancel, {});
    const beforeCancel = Date.now() - 1;
    later(MINUTE);
    await store(beforeCancel);
    await expect(begin(t)).rejects.toThrow("A baseline needs 20");
  });

  it("sweeps only old samples", async () => {
    const t = newConvexTest();
    await measure(t, 1, ["ready"], 501);
    later(15 * 24 * 60 * MINUTE);
    await measure(t, 2, ["ready"], 1);
    for (let i = 0; i < 2; i++)
      await t.mutation(savePlaceBackfill.sweepLatencies, {});
    expect(
      await t.run((ctx) => ctx.db.query("saveLatencies").collect()),
    ).toMatchObject([{ ms: 2 }]);
  });
});

describe("an interruption", () => {
  it("before the checkpoint leaves no link and no progress", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    const ids = await manySaves(t, userId, 25);
    await start(t);
    await runBatches(t);
    const { cursor } = await latestRun(t);
    const links = await allLinks(t);
    const twins = await t.run((ctx) =>
      Promise.all(
        [0, 1].map(() =>
          ctx.db.insert("savePlaceLinkJobs", {
            itemId: ids[15],
            attempts: 1,
            nextAttemptAt: 0,
          }),
        ),
      ),
    );
    await resume(t);
    expect(await runBatches(t)).toMatchObject({
      state: "paused",
      pause: "error",
      error: "Error",
      cursor,
    });
    expect(await allLinks(t)).toEqual(links);
    await t.run((ctx) => ctx.db.delete(twins[1]));
    await resume(t);
    const run = await settleRun(t);
    expect(run.state).toBe("finished");
    expect(run.passes[0].counts.saves).toBe(25);
    expect(await allLinks(t)).toHaveLength(25);
  });

  it("after the checkpoint does no batch twice", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await manySaves(t, userId, 35);
    await start(t);
    await runBatches(t);
    await resume(t);
    const late = await nextStep(t);
    await step(t, late);
    const after = await latestRun(t);
    const links = await allLinks(t);
    await step(t, late);
    expect(await latestRun(t)).toEqual(after);
    expect(await allLinks(t)).toEqual(links);

    await resume(t);
    await step(t, { ...late, step: after.step });
    expect(await allLinks(t)).toEqual(links);
    const run = await settleRun(t);
    expect(run.passes.map(({ counts }) => counts.saves)).toEqual([35, 35]);
    expect(writes(run.passes[1])).toBe(0);
  });

  it.each([
    [
      "an operator's pause",
      async (t: TestBackend) => {
        await t.mutation(internal.savePlaceBackfill.pause, {});
      },
      "operator",
    ],
    [
      "a control that was off",
      async (t: TestBackend) => {
        controls("true", "");
        await runBatches(t);
        controls("true", "true");
      },
      "switched_off",
    ],
    [
      "an error",
      async (t: TestBackend) => {
        vi.mocked(overBudget).mockRejectedValueOnce(new Error("Synthetic"));
        await runBatches(t);
      },
      "error",
    ],
  ])(
    "still stops after ten saves when %s comes before the first batch",
    async (_name, interrupt, pause) => {
      const t = newConvexTest();
      const { userId } = await signedInUser(t);
      await manySaves(t, userId, 25);
      await start(t);
      const { runId } = await nextStep(t);
      for (let i = 0; i < 2; i++) {
        await interrupt(t);
        expect(await latestRun(t)).toMatchObject({ state: "paused", pause });
        expect(await allLinks(t)).toEqual([]);
        await resume(t, 100);
      }
      await step(t, { runId, step: 0 });
      expect(await allLinks(t)).toEqual([]);
      expect(await runBatches(t)).toMatchObject({
        state: "paused",
        pause: "first_batch",
        batchSize: 10,
      });
      expect(await allLinks(t)).toHaveLength(10);
      await resume(t, 100);
      expect(await runBatches(t)).toMatchObject({
        pause: "pass_done",
        batchSize: 100,
        passes: [{ batches: 2 }],
      });
      expect(await allLinks(t)).toHaveLength(25);
    },
  );

  it("can start again from zero", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await manySaves(t, userId, 25);
    await start(t);
    await runBatches(t);
    const links = await allLinks(t);
    await t.mutation(internal.savePlaceBackfill.cancel, {});
    const run = await backfill(t);
    expect(run.passes.map(writes)).toEqual([15, 0]);
    expect((await allLinks(t)).slice(0, 10)).toEqual(links);
  });

  it("reads a batch that costs too much again in smaller parts", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await manySaves(t, userId, 7);
    vi.mocked(overBudget).mockResolvedValueOnce(true);
    await start(t);
    await step(t, await nextStep(t));
    expect(await allLinks(t)).toEqual([]);
    expect(await latestRun(t)).toMatchObject({
      state: "running",
      batchSize: 5,
    });
    const run = await settleRun(t);
    expect(run.passes.map(({ counts }) => counts.saves)).toEqual([7, 7]);
  });

  const TIMED_OUT = new Error(
    "Function execution timed out (maximum duration: 1s)",
  );
  const act = async (t: TestBackend) =>
    t.action(internal.savePlaceBackfill.runStep, await nextStep(t));

  it("reads a batch that ran out of time again in smaller parts", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await manySaves(t, userId, 12);
    await start(t);
    const sizes: number[] = [];
    for (let i = 0; i < 3; i++) {
      vi.mocked(overBudget).mockRejectedValueOnce(TIMED_OUT);
      await act(t);
      expect(await allLinks(t)).toEqual([]);
      expect(await latestRun(t)).toMatchObject({ state: "running" });
      sizes.push((await latestRun(t)).batchSize);
    }
    expect(sizes).toEqual([5, 2, 1]);
    await act(t);
    expect(await latestRun(t)).toMatchObject({
      state: "paused",
      pause: "first_batch",
    });
    expect(await allLinks(t)).toHaveLength(1);
    const run = await settleRun(t);
    expect(run.passes.map(({ counts }) => counts.saves)).toEqual([12, 12]);
    expect(await allLinks(t)).toHaveLength(12);
  });

  it("pauses when one save alone runs out of time", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await manySaves(t, userId, 3);
    await start(t);
    await t.mutation(internal.savePlaceBackfill.pause, {});
    await resume(t, 1);
    vi.mocked(overBudget).mockRejectedValueOnce(TIMED_OUT);
    await act(t);
    expect(await latestRun(t)).toMatchObject({
      state: "paused",
      pause: "error",
      error: "limit",
    });
    expect(await allLinks(t)).toEqual([]);
  });

  it("ignores a late failure once the run was paused", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await manySaves(t, userId, 3);
    await start(t);
    const at = await nextStep(t);
    await t.mutation(internal.savePlaceBackfill.pause, {});
    const paused = await latestRun(t);
    await t.mutation(internal.savePlaceBackfill.stepFailed, {
      ...at,
      error: "limit",
      isLimit: true,
    });
    expect(await latestRun(t)).toEqual(paused);
  });

  it("previews the same counts after a page runs out of time", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await asHistory(() => manySaves(t, userId, 30));
    const { pages: _pages, ...whole } = await preview(t);
    expect(whole).toMatchObject({ scanComplete: true, saves: { saves: 30 } });
    vi.mocked(overBudget)
      .mockRejectedValueOnce(TIMED_OUT)
      .mockRejectedValueOnce(TIMED_OUT);
    const { pages, ...retried } = await preview(t, { pageSize: 100 });
    expect(retried).toEqual(whole);
    expect(pages).toBe(4);
  });

  it("reports a preview that cannot go on as incomplete", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await asHistory(() => manySaves(t, userId, 5));
    vi.mocked(overBudget).mockRejectedValue(TIMED_OUT);
    const stuck = await preview(t);
    vi.mocked(overBudget).mockRejectedValue(new Error("Synthetic"));
    const broken = await preview(t);
    vi.mocked(overBudget).mockReset();
    expect(stuck).toMatchObject({
      scanComplete: false,
      scanStopped: "limit",
      pages: 6,
      readiness: { ready: false },
      saves: { saves: 0 },
    });
    expect(broken).toMatchObject({
      scanComplete: false,
      scanStopped: "error",
      pages: 1,
      readiness: { ready: false },
    });
  });

  it("waits for queued links before the second pass", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await manySaves(t, userId, 3);
    await start(t);
    await runBatches(t);
    await savePlacesOf(t, userId, [pin("New")]);
    await expect(resume(t)).rejects.toThrow("still queued");
    const [job] = await linkJobs(t);
    await t.run((ctx) => ctx.db.patch(job._id, { nextAttemptAt: undefined }));
    await expect(resume(t)).rejects.toThrow("link job failed");
    await runLinkJobs(t);
    await resume(t);
    expect(await runBatches(t)).toMatchObject({ state: "finished" });
  });

  it("stops when a later pass finds a save that nothing explains", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await manySaves(t, userId, 3);
    await start(t);
    await runBatches(t);
    await manySaves(t, userId, 1);
    await resume(t);
    const run = await runBatches(t);
    expect(run).toMatchObject({ state: "paused", pause: "difference" });
    expect((await settleRun(t)).passes.map(writes)).toEqual([3, 1, 0]);
  });
});

describe("changes during a run", () => {
  async function halfway(count = 25) {
    const t = newConvexTest();
    const person = await signedInUser(t, { pro: true });
    const ids = await manySaves(t, person.userId, count);
    await start(t);
    await runBatches(t);
    return { t, person, ids };
  }

  it("keeps an edit, a correction, a retry and a deletion on both sides of the checkpoint", async () => {
    const { t, person, ids } = await halfway();
    for (const at of [0, 20]) {
      await t.run((ctx) =>
        patchSave(ctx, ids[at], {
          places: ["Edited"],
          placePins: [pin("Edited")],
        }),
      );
      const lookup = await person.t.query(api.placeCorrections.getPlaces, {
        itemId: ids[at + 1],
      });
      await person.t.mutation(api.placeCorrections.savePlaces, {
        itemId: ids[at + 1],
        version: lookup!.version,
        places: [pin("Corrected")],
      });
      await t.run((ctx) =>
        patchSave(ctx, ids[at + 2], { status: "processing" }),
      );
      await person.t.mutation(api.items.deleteItem, { id: ids[at + 3] });
    }
    await resume(t);
    expect((await settleRun(t)).state).toBe("finished");
    for (const at of [0, 20]) {
      expect(await linksOfSave(t, ids[at])).toMatchObject([
        { name: "Edited", corrected: false },
      ]);
      expect(await linksOfSave(t, ids[at + 1])).toMatchObject([
        { name: "Corrected", corrected: true },
      ]);
      expect(await linksOfSave(t, ids[at + 2])).toEqual([]);
      expect(await linksOfSave(t, ids[at + 3])).toEqual([]);
    }
    expect(await linkJobs(t)).toEqual([]);
    expect((await verify(t)).complete).toBe(true);
  });

  it("ends a pass at the newest save it started with", async () => {
    const { t, person } = await halfway(12);
    const added = [];
    for (let i = 0; i < 15; i++)
      added.push(await savePlacesOf(t, person.userId, [pin("New")]));
    await runLinkJobs(t);
    await resume(t);
    const run = await runBatches(t);
    expect(run).toMatchObject({ pause: "pass_done" });
    expect(run.passes[0].counts.saves).toBe(12);
    for (const itemId of added)
      expect(await linksOfSave(t, itemId)).toHaveLength(1);
    expect((await settleRun(t)).passes[1].counts.saves).toBe(27);
    expect((await verify(t)).complete).toBe(true);
  });

  it("adds nothing for an account that starts deleting", async () => {
    const { t, person, ids } = await halfway();
    const other = await signedInUser(t);
    const [kept] = await manySaves(t, other.userId, 1);
    await person.t.mutation(api.users.deleteCurrentUserAccount, {});
    const count = (await allLinks(t)).length;
    await resume(t);
    await runBatches(t);
    expect((await allLinks(t)).length).toBeLessThanOrEqual(count + 1);
    expect(await linksOfSave(t, ids[20])).toEqual([]);
    for (let pass = 0; pass < 10; pass++)
      await t.mutation(internal.users.processAccountDeletion, {
        userId: person.userId,
      });
    expect((await settleRun(t)).state).toBe("finished");
    expect((await allLinks(t)).map(({ itemId }) => itemId)).toEqual([kept]);
    expect((await verify(t)).complete).toBe(true);
  });

  it("follows a merge that finishes between two passes", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await seedLisbon(t);
    const pair = await importedPair(
      t,
      named("a", "Castelo Sintetico"),
      named("b", "Synthetic Castle", { lat: SPOT.lat + 0.001 }),
    );
    const itemId = await asHistory(() =>
      savePlacesOf(t, userId, [pin("Castle", "I1")]),
    );
    await start(t);
    await runBatches(t);
    await t.run(async (ctx) => {
      const [link] = await ctx.db.query("savePlaceLinks").collect();
      await ctx.db.patch(link._id, {
        resolution: "matched",
        placeId: pair.loserId,
        matchedRef: { provider: "apple", ref: "I1" },
      });
    });
    await merge(t, { ...pair, keep: [{ provider: "overture", ref: "a" }] });
    await resume(t);
    expect((await settleRun(t)).state).toBe("finished");
    expect(await linksOfSave(t, itemId)).toMatchObject([
      { placeId: pair.survivorId },
    ]);
  });

  it("keeps the place private when its venue is missing", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    const placeId = await venue(t, "Orchid", "I1");
    await asHistory(() => savePlacesOf(t, userId, [pin(SECRET, "I1")]));
    await start(t);
    await runBatches(t);
    await t.run((ctx) => ctx.db.delete(placeId));
    expect((await verify(t)).links.danglingVenueLinks).toBe(1);
    await resume(t);
    expect((await settleRun(t)).state).toBe("finished");
    const [link] = await allLinks(t);
    expect(link).toMatchObject({
      name: SECRET,
      resolution: "ambiguous",
      reason: "catalog_broken",
    });
    expect(link.placeId).toBeUndefined();
  });

  it("repairs an older mapping by replay and keeps newer saves", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    const ids = await manySaves(t, userId, 12);
    await backfill(t);
    const right = await allLinks(t);
    await t.run(async (ctx) => {
      for (const { _id } of right)
        await ctx.db.patch(_id, { mappingVersion: 0, name: "Wrong" });
      await patchSave(ctx, ids[0], {
        places: ["Newer"],
        placePins: [pin("Newer")],
      });
    });
    expect((await verify(t)).complete).toBe(false);
    const run = await backfill(t);
    expect(run.passes[0].counts).toMatchObject({
      olderMappingSaves: 11,
      staleSaves: 0,
    });
    expect(await linksOfSave(t, ids[0])).toMatchObject([{ name: "Newer" }]);
    const names = (links: Link[]) => links.slice(-11).map(({ name }) => name);
    expect(names(await allLinks(t))).not.toContain("Wrong");
    expect((await verify(t)).complete).toBe(true);
  });
});

describe("the audits in both directions", () => {
  async function verified() {
    const t = newConvexTest();
    const { ana, ben, saves } = await mixedHistory(t);
    await backfill(t);
    const report = await verify(t);
    expect(report.complete).toBe(true);
    expect(report.saves.links_candidate).toBe(1);
    const [first] = await linksOfSave(t, saves.many);
    const change = (fields: Partial<WithoutSystemFields<Link>>) =>
      t.run((ctx) => ctx.db.patch(first._id, fields));
    return { t, ana, ben, saves, first, change };
  }

  type Setup = Awaited<ReturnType<typeof verified>>;

  const errors: [string, string[], (setup: Setup) => Promise<unknown>][] = [
    [
      "a missing occurrence",
      ["saves.staleSaves"],
      ({ t, first }) => t.run((ctx) => ctx.db.delete(first._id)),
    ],
    [
      "a save with none of its links",
      ["saves.unlinkedSaves"],
      ({ t, saves }) =>
        t.run(async (ctx) => {
          for (const link of await ctx.db.query("savePlaceLinks").collect())
            if (link.itemId === saves.theirs) await ctx.db.delete(link._id);
        }),
    ],
    [
      "a wrong order",
      ["saves.staleSaves"],
      ({ change }) => change({ order: 9 }),
    ],
    [
      "a wrong source position",
      ["saves.staleSaves"],
      ({ change }) => change({ sources: [{ kind: "name", index: 9 }] }),
    ],
    [
      "a wrong resolution",
      ["saves.catalogChangedSaves"],
      ({ change }) =>
        change({
          resolution: "candidate",
          placeId: undefined,
          matchedRef: undefined,
        }),
    ],
    [
      "a venue on a link that is not matched",
      ["links.inconsistentLinks", "saves.catalogChangedSaves"],
      ({ change }) => change({ resolution: "candidate" }),
    ],
    [
      "a wrong owner",
      ["links.wrongOwnerLinks", "saves.staleSaves"],
      ({ change, ben }) => change({ userId: ben.userId }),
    ],
    [
      "an owner who is gone",
      ["links.wrongOwnerLinks"],
      ({ t, ana }) => t.run((ctx) => ctx.db.delete(ana.userId)),
    ],
    [
      "a duplicate key",
      ["links.duplicateLinks", "saves.staleSaves"],
      ({ t, first: { _id, _creationTime, ...fields } }) =>
        t.run((ctx) => ctx.db.insert("savePlaceLinks", fields)),
    ],
    [
      "a link whose save is gone",
      ["links.orphanLinks"],
      ({ t, saves }) => t.run((ctx) => ctx.db.delete(saves.shared)),
    ],
    [
      "a venue that is gone",
      ["links.danglingVenueLinks", "saves.catalogChangedSaves"],
      ({ t, first }) => t.run((ctx) => ctx.db.delete(first.placeId!)),
    ],
  ];

  it.each(errors)(
    "catch %s, and the sweep or a new run repairs it",
    async (_name, blocking, introduce) => {
      const setup = await verified();
      const { t } = setup;
      await introduce(setup);
      const report = await verify(t);
      expect(report.complete).toBe(false);
      expect([...report.readiness.blocking].sort()).toEqual(blocking);
      await audit(t);
      if (blocking.includes("saves.unlinkedSaves")) await backfill(t);
      expect((await verify(t)).complete).toBe(true);
    },
  );

  it("never call a cut scan, a paused run or a queued save complete", async () => {
    const { t, ana } = await verified();
    expect(await verify(t, { pageSize: 1, maxPages: 5 })).toMatchObject({
      complete: false,
      scanComplete: false,
    });
    await savePlacesOf(t, ana.userId, [pin("New")]);
    expect((await verify(t)).readiness.blocking).toEqual([
      "saves.pendingSaves",
      "jobs.waitingJobs",
    ]);
    await runLinkJobs(t);
    expect((await verify(t)).complete).toBe(true);
    await start(t);
    expect((await verify(t)).complete).toBe(false);
  });
});
