import type { FunctionArgs } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id, TableNames } from "./_generated/dataModel";
import { overBudget } from "./model/countScan";
import { setProviderRef } from "./model/providerRefs";
import { auditLink } from "./model/savePlaceLinkAudit";
import { importedPair, merge } from "./placeIdentity.test.helpers";
import { seedLisbon } from "./placeImportPreview.test.helpers";
import { named } from "./placeImports.test.helpers";
import { insertPlace } from "./placeRefs.test.helpers";
import {
  allLinks,
  audit,
  linkJobs,
  linksOfSave,
  pin,
  reconcile,
  runLinkJobs,
  savePlacesOf,
  SPOT,
} from "./savePlaceLinks.test.helpers";
import {
  newConvexTest,
  patchSave,
  signedInUser,
  type TestBackend,
} from "./test.setup";

vi.mock("./model/countScan", { spy: true });
vi.mock("./model/savePlaceLinkAudit", { spy: true });

const editor = internal.placeEditor;
const SECRET = "Marta's birthday spot";
const MINUTE = 60_000;

const logs: string[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 26) });
  vi.stubEnv("SAVE_PLACE_LINKS_ENABLED", "true");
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

async function venue(
  t: TestBackend,
  name: string,
  appleId: string,
  fields: Partial<Doc<"places">> = {},
) {
  const placeId = await insertPlace(t, name, { ...SPOT, ...fields });
  await t.run((ctx) =>
    setProviderRef(ctx, {
      placeId,
      provider: "apple",
      ref: appleId,
      mode: "attach",
      matchedBy: "editor",
    }),
  );
  return placeId;
}

const patch = (
  t: TestBackend,
  itemId: Id<"items">,
  fields: Partial<Doc<"items">>,
) => t.run((ctx) => patchSave(ctx, itemId, fields));

const scheduled = (t: TestBackend) =>
  t.run(async (ctx) =>
    (await ctx.db.system.query("_scheduled_functions").collect()).filter(
      ({ name }) => name.startsWith("savePlaceLinks"),
    ),
  );

const brief = (links: Doc<"savePlaceLinks">[]) =>
  links.map(({ key, resolution, reason }) =>
    [key, resolution, reason].filter(Boolean).join(" "),
  );

async function candidatePages(t: TestBackend, pageSize?: number) {
  const pages: string[][] = [];
  let after: FunctionArgs<typeof internal.savePlaceLinks.candidates>["after"] =
    pageSize === undefined ? undefined : { cursor: null, pageSize };
  do {
    const { appleIds, next } = await t.query(
      internal.savePlaceLinks.candidates,
      { after },
    );
    pages.push(appleIds);
    after = next && pageSize !== undefined ? { pageSize, ...next } : next;
  } while (after !== undefined);
  return pages;
}

const waitingIds = async (t: TestBackend, pageSize?: number) =>
  (await candidatePages(t, pageSize)).flat();

async function correct(
  person: Awaited<ReturnType<typeof signedInUser>>,
  itemId: Id<"items">,
  places: FunctionArgs<typeof api.placeCorrections.savePlaces>["places"],
) {
  const { version } = (await person.t.query(api.placeCorrections.getPlaces, {
    itemId,
  }))!;
  await person.t.mutation(api.placeCorrections.savePlaces, {
    itemId,
    version,
    places,
  });
}

describe("two accounts and one venue", () => {
  it("links both saves to it and keeps each person's own wording and pin", async () => {
    const t = newConvexTest();
    const ana = await signedInUser(t);
    const ben = await signedInUser(t);
    const placeId = await venue(t, "Orchid", "I1");
    const first = await savePlacesOf(t, ana.userId, [pin(SECRET, "I1")]);
    const second = await savePlacesOf(t, ben.userId, [
      pin("Orchid Bar", "I1", { lat: SPOT.lat + 0.001 }),
    ]);
    const before = await t.run((ctx) => ctx.db.query("places").collect());
    await runLinkJobs(t);
    const [mine] = await linksOfSave(t, first);
    const [theirs] = await linksOfSave(t, second);
    expect(mine).toMatchObject({
      userId: ana.userId,
      name: SECRET,
      point: SPOT,
      placeId,
      matchedRef: { provider: "apple", ref: "I1" },
      resolution: "matched",
    });
    expect(theirs).toMatchObject({
      userId: ben.userId,
      name: "Orchid Bar",
      placeId,
    });
    expect(await linkJobs(t)).toEqual([]);

    await ana.t.mutation(api.items.deleteItem, { id: first });
    expect(await allLinks(t)).toEqual([theirs]);
    expect(await t.run((ctx) => ctx.db.query("places").collect())).toEqual(
      before,
    );
  });

  it("keeps the other links when one account is deleted", async () => {
    const t = newConvexTest();
    const ana = await signedInUser(t);
    const ben = await signedInUser(t);
    await venue(t, "Orchid", "I1");
    await savePlacesOf(t, ana.userId, [pin("Orchid", "I1")]);
    const kept = await savePlacesOf(t, ben.userId, [pin("Orchid", "I1")]);
    await runLinkJobs(t);
    vi.stubEnv("SAVE_PLACE_LINKS_ENABLED", "");
    await ana.t.mutation(api.users.deleteCurrentUserAccount, {});
    for (let pass = 0; pass < 10; pass++)
      await t.mutation(internal.users.processAccountDeletion, {
        userId: ana.userId,
      });
    expect(await t.run((ctx) => ctx.db.get(ana.userId))).toBeNull();
    expect((await allLinks(t)).map(({ itemId }) => itemId)).toEqual([kept]);
  });
});

describe("one save", () => {
  it("keeps three stops, their order and two branches of one name apart", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    const far = { lat: SPOT.lat + 0.05 };
    const near = await venue(t, "Manteigaria", "I1");
    const other = await venue(t, "Manteigaria", "I2", far);
    const itemId = await savePlacesOf(t, userId, [
      pin("Manteigaria", "I1"),
      pin("Ramiro"),
      pin("Manteigaria", "I2", far),
    ]);
    await runLinkJobs(t);
    const links = await linksOfSave(t, itemId);
    expect(brief(links)).toEqual([
      "manteigaria matched",
      "ramiro missing_id",
      "manteigaria#2 matched",
    ]);
    expect(links.map(({ placeId }) => placeId)).toEqual([
      near,
      undefined,
      other,
    ]);
    expect(links[0].sources).toEqual([
      { kind: "name", index: 0 },
      { kind: "pin", index: 0 },
    ]);
  });

  it("writes nothing on a second pass, whatever the order of the jobs", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await venue(t, "Orchid", "I1");
    const itemId = await savePlacesOf(t, userId, [
      pin("Orchid", "I1"),
      pin("New", "I9"),
      pin("Ramiro"),
    ]);
    await reconcile(t, itemId);
    const links = await allLinks(t);
    vi.setSystemTime(Date.now() + MINUTE);
    await reconcile(t, itemId);
    await reconcile(t, itemId);
    expect(await allLinks(t)).toEqual(links);
  });

  it("says why a place stays private", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await venue(t, "Far", "I1", { lat: 38.8 });
    await venue(t, "Elsewhere", "I2", { city: "Porto" });
    await insertPlace(t, "Twin", { appleId: "I3" });
    await insertPlace(t, "Twin", { appleId: "I3" });
    const itemId = await savePlacesOf(
      t,
      userId,
      [
        pin("Far", "I1"),
        pin("Elsewhere", "I2"),
        pin("Twin", "I3"),
        pin("Unknown", "I4"),
        pin("No id"),
        pin("Rua Augusta 24", "I5"),
        pin("Clinic", "I6", { category: "Hospital" }),
        pin("Shared", "I7"),
        pin("Other", "I7"),
      ],
      {},
    );
    await patch(t, itemId, {
      places: [
        ...(await t.run(async (ctx) => (await ctx.db.get(itemId))!.places!)),
        "Name only",
      ],
    });
    await runLinkJobs(t);
    const links = await linksOfSave(t, itemId);
    expect(brief(links)).toEqual([
      "far ambiguous point_conflict",
      "elsewhere ambiguous city_conflict",
      "twin ambiguous catalog_duplicate",
      "unknown candidate",
      "noid missing_id",
      "ruaaugusta24 excluded address",
      "clinic excluded sensitive",
      "shared ambiguous save_conflict",
      "other ambiguous save_conflict",
      "nameonly name_only",
    ]);
    expect(links.every(({ placeId }) => placeId === undefined)).toBe(true);
    expect(await t.query(internal.savePlaceLinks.candidates, {})).toEqual({
      appleIds: ["I4"],
    });
  });

  it("keeps a removed place as a private link with its reason", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await venue(t, "Orchid", "I1");
    const itemId = await savePlacesOf(t, userId, [pin("Orchid", "I1")]);
    vi.setSystemTime(Date.now() + MINUTE);
    await t.run((ctx) =>
      ctx.db.insert("placeRemovals", {
        userId,
        name: "Orchid",
        city: "Lisbon",
        ...SPOT,
        appleId: "I1",
      }),
    );
    await runLinkJobs(t);
    expect(brief(await linksOfSave(t, itemId))).toEqual([
      "orchid excluded removed",
    ]);
  });

  it("leaves no link for a save without places", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await savePlacesOf(t, userId, []);
    await runLinkJobs(t);
    expect(await allLinks(t)).toEqual([]);
    expect(await linkJobs(t)).toEqual([]);
  });
});

describe("the writers", () => {
  it("queues only the item id, in the save's own transaction", async () => {
    const t = newConvexTest();
    const { t: person } = await signedInUser(t, { pro: true });
    const itemId = await person.mutation(api.items.savePickedPlace, {
      operationId: "place:3f2b1c9e-1d2a-4f7e-9b8a-0c1d2e3f4a5b",
      name: "Orchid",
      ...SPOT,
      city: "Lisbon",
      address: "Rua Inventada 1",
    });
    expect((await scheduled(t)).map(({ args }) => args)).toEqual([
      [{ itemId }],
    ]);
    const [job] = await linkJobs(t);
    expect(Object.keys(job).sort()).toEqual([
      "_creationTime",
      "_id",
      "attempts",
      "itemId",
      "nextAttemptAt",
    ]);
    await runLinkJobs(t);
    expect(brief(await linksOfSave(t, itemId))).toEqual(["orchid missing_id"]);
  });

  it("follows a save from processing to ready, a later pin, a retry and a deletion", async () => {
    const t = newConvexTest();
    const person = await signedInUser(t, { pro: true });
    await venue(t, "Orchid", "I1");
    const itemId = await savePlacesOf(t, person.userId, [], {
      status: "processing",
      processingRunId: "run",
      url: "https://example.com/reel",
    });
    await runLinkJobs(t);
    expect(await allLinks(t)).toEqual([]);

    await t.mutation(internal.items.finalizeItem, {
      itemId,
      runId: "run",
      reading: { title: "A reel" },
      classification: {
        title: "A reel",
        description: "",
        tags: [],
        intents: [],
        cities: ["Lisbon"],
        places: ["Orchid"],
      },
    });
    await runLinkJobs(t);
    expect(brief(await linksOfSave(t, itemId))).toEqual(["orchid name_only"]);

    const lookup = await t.query(internal.placePins.toLocate, { itemId });
    await t.mutation(internal.placePins.storePins, {
      itemId,
      version: lookup!.version,
      found: [pin("Orchid", "I1")],
    });
    await runLinkJobs(t);
    expect(brief(await linksOfSave(t, itemId))).toEqual(["orchid matched"]);

    await t.run((ctx) => ctx.db.patch(itemId, { enrichment: "partial" }));
    expect(await person.t.mutation(api.items.retryItem, { id: itemId })).toBe(
      "scheduled",
    );
    await runLinkJobs(t);
    expect(await allLinks(t)).toEqual([]);
    await patch(t, itemId, { status: "ready" });
    await runLinkJobs(t);
    expect(brief(await linksOfSave(t, itemId))).toEqual(["orchid matched"]);

    await person.t.mutation(api.items.deleteItem, { id: itemId });
    expect(await allLinks(t)).toEqual([]);
    expect(await linkJobs(t)).toEqual([]);
  });

  it("links every part of a list that was split by city", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t, { pro: true });
    const itemId = await savePlacesOf(t, userId, [pin("Orchid", "I1")], {
      url: "https://example.com/list",
      title: "Lisbon",
      processingRunId: "run",
    });
    const added = await t.mutation(internal.items.addPlaceListParts, {
      itemId,
      runId: "run",
      parts: [
        {
          title: "Porto",
          cities: ["Porto"],
          places: ["Tasca"],
          pins: [],
          content: "",
        },
      ],
    } as FunctionArgs<typeof internal.items.addPlaceListParts>);
    expect(added).toBe(1);
    await runLinkJobs(t);
    expect(brief(await allLinks(t)).sort()).toEqual([
      "orchid candidate",
      "tasca name_only",
    ]);
  });

  it("follows a person's correction and never brings the old pin back", async () => {
    const t = newConvexTest();
    const person = await signedInUser(t, { pro: true });
    await venue(t, "Orchid", "I1");
    const right = await venue(t, "Orquidea", "I2");
    const itemId = await savePlacesOf(t, person.userId, [
      pin("Orchid", "I1"),
      pin("Ramiro"),
    ]);
    await runLinkJobs(t);
    const { version } = (await person.t.query(api.placeCorrections.getPlaces, {
      itemId,
    }))!;
    await person.t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version,
      places: [pin("Orquidea", "I2")],
    });
    await reconcile(t, itemId);
    await reconcile(t, itemId);
    const links = await linksOfSave(t, itemId);
    expect(brief(links)).toEqual(["orquidea matched"]);
    expect(links[0]).toMatchObject({ corrected: true, placeId: right });
  });

  it("lets go of a venue once small moves have carried the pin away", async () => {
    const t = newConvexTest();
    const person = await signedInUser(t, { pro: true });
    await venue(t, "Orchid", "I1");
    const itemId = await savePlacesOf(t, person.userId, [pin("Orchid", "I1")]);
    await runLinkJobs(t);
    const seen: string[] = [];
    for (const step of [1, 2, 3, 4]) {
      const { version } = (await person.t.query(
        api.placeCorrections.getPlaces,
        { itemId },
      ))!;
      const moved = pin("Orchid", "I1", { lat: SPOT.lat + step * 0.0012 });
      await person.t.mutation(api.placeCorrections.savePlaces, {
        itemId,
        version,
        places: [moved],
      });
      await runLinkJobs(t);
      const fresh = await savePlacesOf(t, person.userId, [moved]);
      await runLinkJobs(t);
      const [line] = brief(await linksOfSave(t, itemId));
      expect(brief(await linksOfSave(t, fresh))).toEqual([line]);
      seen.push(line);
    }
    expect(seen[0]).toBe("orchid matched");
    expect(seen.at(-1)).toBe("orchid ambiguous point_conflict");
  });

  it("leaves the save and its lightweight copy as they are", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await venue(t, "Orchid", "I1");
    await savePlacesOf(t, userId, [pin("Orchid", "I1")]);
    const read = () =>
      t.run(async (ctx) => ({
        items: await ctx.db.query("items").collect(),
        copies: await ctx.db.query("savePlaces").collect(),
        places: await ctx.db.query("places").collect(),
        refs: await ctx.db.query("placeProviderRefs").collect(),
      }));
    const before = await read();
    await runLinkJobs(t);
    expect(await read()).toEqual(before);
  });

  it("does not start a historical run from the savePlaces backfill", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    vi.stubEnv("SAVE_PLACE_LINKS_ENABLED", "");
    await savePlacesOf(t, userId, [pin("Orchid", "I1")]);
    vi.stubEnv("SAVE_PLACE_LINKS_ENABLED", "true");
    await t.mutation(internal.savePlaces.backfillPage, { cursor: null });
    expect(await linkJobs(t)).toEqual([]);
    const report = await audit(t);
    expect(report.saves.unlinkedSaves).toBe(1);
    expect(report.readiness).toMatchObject({
      ready: true,
      investigate: ["saves.unlinkedSaves"],
    });
    expect(await allLinks(t)).toEqual([]);
  });
});

describe("stale and lost jobs", () => {
  it("never brings back a deleted save or an account that is being deleted", async () => {
    const t = newConvexTest();
    const person = await signedInUser(t);
    const gone = await savePlacesOf(t, person.userId, [pin("Orchid", "I1")]);
    const left = await savePlacesOf(t, person.userId, [pin("Ramiro", "I2")]);
    await person.t.mutation(api.items.deleteItem, { id: gone });
    await reconcile(t, gone);
    await t.run((ctx) => ctx.db.patch(person.userId, { deleting: true }));
    await reconcile(t, left);
    expect(await allLinks(t)).toEqual([]);
  });

  it("recovers a job that never ran, and stops after five attempts", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    const itemId = await savePlacesOf(t, userId, [pin("Orchid", "I1")]);
    const recover = () => t.mutation(internal.savePlaceLinks.recover, {});
    await recover();
    expect(await scheduled(t)).toHaveLength(1);
    for (let i = 0; i < 8; i++) {
      vi.setSystemTime(Date.now() + 24 * 60 * MINUTE);
      await recover();
    }
    expect(await scheduled(t)).toHaveLength(5);
    expect(await linkJobs(t)).toMatchObject([{ itemId, attempts: 5 }]);

    const report = await audit(t);
    expect(report.jobs.failedJobs).toBe(1);
    expect(report.readiness.ready).toBe(false);
    expect(brief(await linksOfSave(t, itemId))).toEqual(["orchid candidate"]);
    expect((await audit(t)).readiness.ready).toBe(true);
  });

  it("gives a save that is edited again a fresh set of attempts", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    const itemId = await savePlacesOf(t, userId, [pin("Orchid", "I1")]);
    vi.setSystemTime(Date.now() + 60 * MINUTE);
    await t.mutation(internal.savePlaceLinks.recover, {});
    await patch(t, itemId, { placePins: [pin("Orchid", "I2")] });
    expect(await linkJobs(t)).toMatchObject([{ attempts: 1 }]);
  });
});

describe("switched off", () => {
  it("queues and writes nothing, but still removes links with their save", async () => {
    const t = newConvexTest();
    const person = await signedInUser(t);
    const itemId = await savePlacesOf(t, person.userId, [pin("Orchid", "I1")]);
    await runLinkJobs(t);
    await patch(t, itemId, { placePins: [pin("Orchid", "I2")] });
    vi.stubEnv("SAVE_PLACE_LINKS_ENABLED", "false");
    const before = await allLinks(t);
    await reconcile(t, itemId);
    vi.setSystemTime(Date.now() + 60 * MINUTE);
    const jobs = await linkJobs(t);
    await t.mutation(internal.savePlaceLinks.recover, {});
    expect(await linkJobs(t)).toEqual(jobs);
    await savePlacesOf(t, person.userId, [pin("Ramiro", "I3")]);
    expect(await linkJobs(t)).toEqual(jobs);
    expect(await allLinks(t)).toEqual(before);
    expect(await t.action(internal.savePlaceLinks.audit, {})).toBeNull();

    await person.t.mutation(api.items.deleteItem, { id: itemId });
    expect(await allLinks(t)).toEqual([]);
    expect(await linkJobs(t)).toEqual([]);
  });

  it("repairs, once back on, a linked save that changed while it was off", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    const itemId = await savePlacesOf(t, userId, [pin("Orchid", "I1")]);
    await runLinkJobs(t);
    vi.stubEnv("SAVE_PLACE_LINKS_ENABLED", "");
    await patch(t, itemId, {
      places: ["Ramiro"],
      placePins: [pin("Ramiro", "I2")],
    });
    expect((await audit(t, { readOnly: true })).saves.staleSaves).toBe(1);
    expect(brief(await allLinks(t))).toEqual(["orchid candidate"]);
    vi.stubEnv("SAVE_PLACE_LINKS_ENABLED", "true");
    expect((await audit(t)).repairs.repairedSaves).toBe(1);
    expect(brief(await allLinks(t))).toEqual(["ramiro candidate"]);
  });
});

describe("the catalog changes under a link", () => {
  it("keeps a match when its reference retires or goes, and the audit says so", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    const placeId = await venue(t, "Orchid", "I1");
    const itemId = await savePlacesOf(t, userId, [pin("Orchid", "I1")]);
    await runLinkJobs(t);
    const links = await allLinks(t);
    await t.run((ctx) =>
      setProviderRef(ctx, {
        placeId,
        provider: "apple",
        ref: "I1",
        mode: "retire",
        matchedBy: "editor",
      }),
    );
    await reconcile(t, itemId);
    expect(await allLinks(t)).toEqual(links);

    await t.run(async (ctx) => {
      const ref = await ctx.db.query("placeProviderRefs").unique();
      await ctx.db.delete(ref!._id);
      await ctx.db.patch(placeId, { appleId: undefined });
    });
    await reconcile(t, itemId);
    expect(await allLinks(t)).toEqual(links);
    expect((await audit(t)).saves.matchedWithoutRef).toBe(1);
  });

  it("links a new save through a retired reference", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    const placeId = await venue(t, "Orchid", "I1");
    await t.run((ctx) =>
      setProviderRef(ctx, {
        placeId,
        provider: "apple",
        ref: "I2",
        mode: "replace",
        matchedBy: "editor",
      }),
    );
    await savePlacesOf(t, userId, [pin("Orchid", "I1")]);
    await runLinkJobs(t);
    expect(await allLinks(t)).toMatchObject([{ placeId }]);
  });

  it("moves a link when its reference is given to another venue", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await venue(t, "Orchid", "I1");
    const right = await insertPlace(t, "Orchid Garden", SPOT);
    await savePlacesOf(t, userId, [pin("Orchid", "I1")]);
    await runLinkJobs(t);
    await t.run(async (ctx) => {
      const ref = await ctx.db.query("placeProviderRefs").unique();
      await ctx.db.patch(ref!.placeId, { appleId: undefined });
      await ctx.db.patch(ref!._id, { placeId: right });
      await ctx.db.patch(right, { appleId: "I1" });
    });
    const report = await audit(t);
    expect(report.saves).toMatchObject({
      catalogChangedSaves: 1,
      staleSaves: 0,
    });
    expect(report.readiness.ready).toBe(true);
    expect(await allLinks(t)).toMatchObject([{ placeId: right }]);
  });

  it("follows a merge to the surviving venue", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await seedLisbon(t);
    const pair = await importedPair(
      t,
      named("a", "Castelo Sintetico"),
      named("b", "Synthetic Castle", { lat: SPOT.lat + 0.001 }),
    );
    const itemId = await savePlacesOf(t, userId, [pin("Castle", "I1")]);
    await runLinkJobs(t);
    await t.run(async (ctx) => {
      const link = await ctx.db.query("savePlaceLinks").unique();
      await ctx.db.patch(link!._id, {
        resolution: "matched",
        placeId: pair.loserId,
        matchedRef: { provider: "apple", ref: "I1" },
      });
    });
    await merge(t, { ...pair, keep: [{ provider: "overture", ref: "a" }] });
    await reconcile(t, itemId);
    expect(await allLinks(t)).toMatchObject([{ placeId: pair.survivorId }]);
    expect((await audit(t)).saves.staleSaves).toBe(0);
  });

  it("links a hidden venue without showing it", async () => {
    const t = newConvexTest();
    const { userId, t: person } = await signedInUser(t);
    const placeId = await venue(t, "Orchid", "I1", { status: "hidden" });
    await savePlacesOf(t, userId, [pin("Orchid", "I1")]);
    await runLinkJobs(t);
    expect(await allLinks(t)).toMatchObject([{ placeId }]);
    expect(await t.run((ctx) => ctx.db.get(placeId))).toMatchObject({
      status: "hidden",
    });
    expect(
      await person.query(api.places.searchCatalog, { text: "Orchid" }),
    ).toEqual([]);
  });
});

describe("the daily audit", () => {
  it("finds and removes a link whose save is gone, and rewrites an older mapping", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    const gone = await savePlacesOf(t, userId, [pin("Orchid", "I1")]);
    await savePlacesOf(t, userId, [pin("Ramiro", "I2")]);
    await runLinkJobs(t);
    await t.run(async (ctx) => {
      await ctx.db.delete(gone);
      for (const link of await ctx.db.query("savePlaceLinks").collect())
        await ctx.db.patch(link._id, { mappingVersion: 0 });
    });
    const report = await audit(t, { pageSize: 1 });
    expect(report.links.orphanLinks).toBe(1);
    expect(report.saves.olderMappingSaves).toBe(1);
    expect(await allLinks(t)).toMatchObject([
      { key: "ramiro", mappingVersion: 1 },
    ]);
    expect((await audit(t)).readiness).toMatchObject({
      ready: true,
      investigate: [],
    });
  });

  it("logs counts and no private fact", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    const itemId = await savePlacesOf(t, userId, [pin(SECRET, "I-PRIVATE")]);
    await runLinkJobs(t);
    const report = JSON.stringify(await audit(t));
    const text = [report, ...logs].join("\n");
    expect(logs.some((line) => line.includes("save_place_links_audit"))).toBe(
      true,
    );
    for (const value of [SECRET, "I-PRIVATE", String(itemId), String(userId)])
      expect(text).not.toContain(value);
  });
});

describe("an unmatched place, from candidate to link", () => {
  async function waiting() {
    const t = newConvexTest();
    const ana = await signedInUser(t);
    const ben = await signedInUser(t);
    const cityId = await seedLisbon(t);
    await savePlacesOf(t, ana.userId, [pin(SECRET, "I77")]);
    await savePlacesOf(t, ben.userId, [pin("Orchid", "I77")]);
    await runLinkJobs(t);
    expect((await allLinks(t)).map(({ resolution }) => resolution)).toEqual([
      "candidate",
      "candidate",
    ]);
    const draft = {
      name: "Orchid Tea Room",
      ...SPOT,
      cityId,
      address: "Largo Inventado 1",
      neighborhood: null,
      postalCode: null,
      kind: "coffee" as const,
      type: null,
      cuisine: null,
      sourceUrl: "https://orchid.example/visit",
    };
    return { t, ana, draft };
  }

  type Draft = FunctionArgs<typeof editor.previewVenue>["draft"];

  async function create(t: TestBackend, draft: Draft) {
    const { confirmation } = await t.query(editor.previewVenue, { draft });
    const outcome = await t.mutation(editor.createVenue, {
      draft,
      confirmation: confirmation ?? "",
    });
    if (outcome.kind !== "saved") throw new Error(JSON.stringify(outcome));
    return outcome.venue;
  }

  it("creates one verified venue and links both saves without a new save", async () => {
    const { t, ana, draft } = await waiting();
    const search = () =>
      ana.t.query(api.places.searchCatalog, { text: "Orchid" });
    expect(await search()).toEqual([]);
    const added = await create(t, { ...draft, appleId: "I77" });
    expect(added.approved).toBe(false);
    const report = await audit(t);
    expect(report.saves.catalogChangedSaves).toBe(2);
    expect(report.repairs.repairedSaves).toBe(2);
    expect((await allLinks(t)).map(({ placeId }) => placeId)).toEqual([
      added.placeId,
      added.placeId,
    ]);
    expect(await t.query(internal.savePlaceLinks.candidates, {})).toEqual({
      appleIds: [],
    });
    expect(await search()).toHaveLength(1);
    expect(JSON.stringify(await search())).not.toContain(SECRET);
    expect(await t.query(editor.candidates, { cityId: draft.cityId })).toEqual(
      [],
    );
  });

  it("adds one venue for two submissions, even under two names", async () => {
    const { t, draft } = await waiting();
    const first = { ...draft, appleId: "I77" };
    const second = { ...first, name: "Casa da Orquidea" };
    const confirmations = [];
    for (const each of [first, second])
      confirmations.push(
        (await t.query(editor.previewVenue, { draft: each })).confirmation!,
      );
    const outcomes = await Promise.all([
      t.mutation(editor.createVenue, {
        draft: first,
        confirmation: confirmations[0],
      }),
      t.mutation(editor.createVenue, {
        draft: second,
        confirmation: confirmations[1],
      }),
    ]);
    expect(outcomes.map(({ kind }) => kind).sort()).toEqual([
      "refused",
      "saved",
    ]);
    expect(await t.run((ctx) => ctx.db.query("places").collect())).toHaveLength(
      1,
    );
    expect(await t.query(editor.previewVenue, { draft: second })).toMatchObject(
      {
        problems: ["apple_id_taken"],
        twins: [{ name: "Orchid Tea Room" }],
      },
    );
  });

  it("reuses a venue that lacks the id", async () => {
    const { t, draft } = await waiting();
    const { placeId, revision } = await create(t, draft);
    await audit(t);
    expect((await allLinks(t)).every((link) => !link.placeId)).toBe(true);
    const save = (appleId: string, at = revision) =>
      t.mutation(editor.saveReference, { placeId, revision: at, appleId });
    expect(await save("not an id")).toEqual({
      kind: "refused",
      problems: ["invalid_apple_id"],
    });
    const outcome = await save("I77");
    expect(outcome).toMatchObject({
      kind: "saved",
      venue: { appleId: "I77", appleFacts: false },
    });
    expect((await save("I77")).kind).toBe("stale");
    await audit(t);
    expect((await allLinks(t)).map((link) => link.placeId)).toEqual([
      placeId,
      placeId,
    ]);
    if (outcome.kind !== "saved") throw new Error();
    expect(await save("I78", outcome.venue.revision)).toEqual({
      kind: "refused",
      problems: ["apple_id_taken"],
    });
  });

  it("refuses an id for a venue that is hidden, unverified or beside its owner", async () => {
    const { t, draft } = await waiting();
    const attempt = async (placeId: Id<"places">) => {
      const { revision } = (await t.query(editor.venue, { placeId }))!;
      return await t.mutation(editor.saveReference, {
        placeId,
        revision,
        appleId: "I77",
      });
    };
    const hidden = await insertPlace(t, "Hidden", { status: "hidden" });
    expect(await attempt(hidden)).toMatchObject({ problems: ["hidden"] });
    const old = await insertPlace(t, "Old import", { status: "catalog" });
    expect(await attempt(old)).toMatchObject({
      problems: ["unverified_facts"],
    });
    await venue(t, "Owner", "I77", { lat: 38.75 });
    const added = await create(t, draft);
    const tables: TableNames[] = ["places", "placeProviderRefs"];
    const read = () =>
      t.run((ctx) =>
        Promise.all(tables.map((table) => ctx.db.query(table).collect())),
      );
    const before = await read();
    expect(await attempt(added.placeId)).toMatchObject({
      problems: ["apple_id_taken"],
    });
    expect(await read()).toEqual(before);
  });

  it("links through a reviewed import that carries the id", async () => {
    const { t } = await waiting();
    await t.mutation(internal.places.storeCatalog, {
      release: "2026-12-16.0",
      places: [
        {
          overtureId: "o1",
          name: "Orchid Tea Room",
          city: "Lisbon",
          ...SPOT,
          kind: "coffee",
          appleId: "I77",
        },
      ],
    });
    await audit(t);
    expect((await allLinks(t)).every((link) => link.placeId)).toBe(true);
  });
});

it("changes no answer of search, Discover or a save", async () => {
  const t = newConvexTest();
  const ana = await signedInUser(t, { pro: true });
  const ben = await signedInUser(t, { pro: true });
  await venue(t, "Orchid", "I1");
  const itemId = await savePlacesOf(t, ana.userId, [pin(SECRET, "I1")]);
  await savePlacesOf(t, ben.userId, [pin("Orchid", "I1")]);
  const reads = async () => [
    await ben.t.query(api.places.searchCatalog, { text: "Orchid" }),
    await ben.t.query(api.places.inArea, {
      box: { south: 38, north: 39, west: -10, east: -9 },
    }),
    await ben.t
      .query(api.placeCorrections.getPlaces, { itemId })
      .catch(() => null),
    await ana.t.query(api.items.getItem, { id: itemId }),
  ];
  const before = await reads();
  await runLinkJobs(t);
  expect(await reads()).toEqual(before);
  expect(JSON.stringify(before.slice(0, 3))).not.toContain(SECRET);
});

describe("the ids that wait for a venue", () => {
  const waitingSave = async (t: TestBackend, appleId = "ID444") => {
    const person = await signedInUser(t, { pro: true });
    const itemId = await savePlacesOf(t, person.userId, [
      pin("Orchid", appleId),
    ]);
    await runLinkJobs(t);
    return { ...person, itemId };
  };
  type Waiting = Awaited<ReturnType<typeof waitingSave>>;

  const stale: [string, (t: TestBackend, save: Waiting) => Promise<unknown>][] =
    [
      [
        "an owner who is deleting the account",
        (t, { userId }) =>
          t.run((ctx) => ctx.db.patch(userId, { deleting: true })),
      ],
      [
        "a pin removed while links were off",
        async (_, save) => {
          vi.stubEnv("SAVE_PLACE_LINKS_ENABLED", "false");
          await correct(save, save.itemId, []);
          vi.stubEnv("SAVE_PLACE_LINKS_ENABLED", "true");
        },
      ],
      [
        "a save that is read again",
        (t, { itemId }) => patch(t, itemId, { status: "processing" }),
      ],
      [
        "a save that is gone",
        (t, { itemId }) => t.run((ctx) => ctx.db.delete(itemId)),
      ],
      [
        "a place that is now private",
        (t, { itemId }) =>
          patch(t, itemId, {
            placePins: [pin("Orchid", "ID444", { category: "Hospital" })],
          }),
      ],
      ["a venue that now has the id", (t) => venue(t, "Orchid", "ID444")],
    ];

  it.each(stale)("leaves out %s", async (_, change) => {
    const t = newConvexTest();
    const save = await waitingSave(t);
    expect(await waitingIds(t)).toEqual(["ID444"]);
    await change(t, save);
    expect((await allLinks(t)).map(({ resolution }) => resolution)).toEqual([
      "candidate",
    ]);
    expect(await waitingIds(t)).toEqual([]);
  });

  it("keeps an id that another save still needs", async () => {
    const t = newConvexTest();
    const gone = [];
    for (let each = 0; each < 4; each++) gone.push(await waitingSave(t));
    await waitingSave(t);
    for (const { userId } of gone)
      await t.run((ctx) => ctx.db.patch(userId, { deleting: true }));
    expect(await waitingIds(t)).toEqual(["ID444"]);
    expect(await candidatePages(t, 2)).toEqual([[], [], ["ID444"]]);
  });

  it("lists each id once, whatever the page size", async () => {
    const t = newConvexTest();
    for (const id of ["ID1", "ID2", "ID2", "ID2", "ID3", "ID4", "ID4"])
      await waitingSave(t, id);
    const { userId } = await waitingSave(t, "ID5");
    await t.run((ctx) => ctx.db.patch(userId, { deleting: true }));
    for (const size of [1, 2, 3, 100])
      expect(await waitingIds(t, size)).toEqual(["ID1", "ID2", "ID3", "ID4"]);
  });

  it("reads a page that costs too much again in smaller parts", async () => {
    const t = newConvexTest();
    for (const id of ["ID1", "ID2", "ID3"]) await waitingSave(t, id);
    vi.mocked(overBudget).mockResolvedValueOnce(true);
    expect(await candidatePages(t)).toEqual([[], ["ID1", "ID2", "ID3"]]);
  });

  it("takes no words for an id, and changes no answer for the person", async () => {
    const t = newConvexTest();
    const person = await signedInUser(t, { pro: true });
    const itemId = await savePlacesOf(t, person.userId, [pin("Ramiro")]);
    await correct(person, itemId, [
      pin("Ramiro"),
      pin("Orchid", "synthetic private wording"),
      pin("Lotus", "ID444"),
    ]);
    const { placePins } = (await t.run((ctx) => ctx.db.get(itemId)))!;
    expect(placePins!.map(({ appleId }) => appleId)).toEqual([
      undefined,
      undefined,
      "ID444",
    ]);
    await runLinkJobs(t);
    expect(brief(await linksOfSave(t, itemId))).toEqual([
      "ramiro missing_id",
      "orchid missing_id",
      "lotus candidate",
    ]);
    expect(await waitingIds(t)).toEqual(["ID444"]);
  });

  it("never lists words that are already stored, or links them", async () => {
    const t = newConvexTest();
    const words = "synthetic private wording";
    const { itemId } = await waitingSave(t);
    await patch(t, itemId, { placePins: [pin("Orchid", words)] });
    await t.run(async (ctx) => {
      const link = await ctx.db.query("savePlaceLinks").unique();
      await ctx.db.patch(link!._id, { appleId: words });
    });
    expect(JSON.stringify(await candidatePages(t, 1))).not.toContain("private");
    await reconcile(t, itemId);
    const [link] = await allLinks(t);
    expect(link).toMatchObject({ resolution: "missing_id" });
    expect(link.appleId).toBeUndefined();
  });

  it("still lets a free account remove a place beside stored words", async () => {
    const t = newConvexTest();
    const person = await signedInUser(t);
    const kept = pin("Orchid", "synthetic private wording");
    const itemId = await savePlacesOf(t, person.userId, [kept, pin("Ramiro")]);
    await correct(person, itemId, [kept]);
    const places = await person.t.query(api.placeCorrections.getPlaces, {
      itemId,
    });
    expect(places!.places.map(({ name }) => name)).toEqual(["Orchid"]);
  });
});

it("counts a repair as undone when links are switched off during the audit", async () => {
  const t = newConvexTest();
  const { userId } = await signedInUser(t);
  const itemId = await savePlacesOf(t, userId, [pin("Orchid", "I1")]);
  await runLinkJobs(t);
  await patch(t, itemId, {
    placePins: [pin("Lotus", "I2")],
    places: ["Lotus"],
  });
  await t.run(async (ctx) => {
    for (const job of await ctx.db.query("savePlaceLinkJobs").collect())
      await ctx.db.delete(job._id);
  });
  const before = await allLinks(t);
  vi.mocked(auditLink).mockImplementationOnce(async () => {
    vi.stubEnv("SAVE_PLACE_LINKS_ENABLED", "false");
    return null;
  });
  const report = await audit(t);
  expect(report.saves.staleSaves).toBe(1);
  expect(report.repairs).toEqual({
    repairedSaves: 0,
    unrepairedSaves: 1,
    failedRepairs: 0,
  });
  expect(report.readiness.investigate).toContain("repairs.unrepairedSaves");
  expect(await allLinks(t)).toEqual(before);
  vi.stubEnv("SAVE_PLACE_LINKS_ENABLED", "true");
  expect((await audit(t)).repairs.repairedSaves).toBe(1);
  expect(brief(await allLinks(t))).toEqual(["lotus candidate"]);
});
