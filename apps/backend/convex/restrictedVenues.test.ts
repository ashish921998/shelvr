import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { seedLisbon } from "./placeImportPreview.test.helpers";
import { insertPlace } from "./placeRefs.test.helpers";
import { restrictedVenues, sweepVenues } from "./restrictedVenues.test.helpers";
import {
  asHistory,
  backfill,
  controls,
  preview,
  resume,
  runBatches,
  settleRun,
  start,
  verify,
  writes,
} from "./savePlaceBackfill.test.helpers";
import {
  allLinks,
  audit,
  linksOfSave,
  pin,
  reconcile,
  runLinkJobs,
  savePlacesOf,
  SPOT,
  venue,
} from "./savePlaceLinks.test.helpers";
import {
  newConvexTest,
  patchSave,
  signedInUser,
  type TestBackend,
} from "./test.setup";

const SECRET = "Marta's birthday spot";
const logs: string[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 27) });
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

const refs = async (t: TestBackend) =>
  (await restrictedVenues(t)).map(({ ref }) => ref);

const brief = (links: Doc<"savePlaceLinks">[]) =>
  links.map(({ resolution, reason, restrictedVenueId }) =>
    [resolution, reason, restrictedVenueId && "shared"]
      .filter(Boolean)
      .join(" "),
  );

const edit = (
  t: TestBackend,
  itemId: Id<"items">,
  fields: Partial<Doc<"items">>,
) => t.run((ctx) => patchSave(ctx, itemId, fields));

const holding = (...placePins: ReturnType<typeof pin>[]) => ({
  status: "ready" as const,
  placePins,
  places: placePins.map(({ name }) => name),
});

async function twoSaves() {
  const t = newConvexTest();
  const ana = await signedInUser(t);
  const ben = await signedInUser(t);
  const mine = await savePlacesOf(t, ana.userId, [pin(SECRET, "I77")]);
  const theirs = await savePlacesOf(t, ben.userId, [pin("Orchid", "I77")]);
  await runLinkJobs(t);
  return { t, ana, ben, mine, theirs };
}

describe("one shared record for an eligible id", () => {
  it("gives two accounts one record and two private links", async () => {
    const { t, ana, ben } = await twoSaves();
    const [shared, ...more] = await restrictedVenues(t);
    expect(more).toEqual([]);
    expect(shared).toEqual({
      _id: shared._id,
      _creationTime: shared._creationTime,
      provider: "apple",
      ref: "I77",
    });
    expect(await allLinks(t)).toMatchObject([
      { userId: ana.userId, name: SECRET, restrictedVenueId: shared._id },
      { userId: ben.userId, name: "Orchid", restrictedVenueId: shared._id },
    ]);
    expect(await t.run((ctx) => ctx.db.query("places").collect())).toEqual([]);
  });

  it.each(["", "1", "false"])(
    "creates none while its own control is %j",
    async (value) => {
      controls("true", "", value);
      const { t } = await twoSaves();
      await audit(t);
      expect(await restrictedVenues(t)).toEqual([]);
      expect(brief(await allLinks(t))).toEqual(["candidate", "candidate"]);
    },
  );

  it("reuses the verified venue, hidden or not, and creates none", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await venue(t, "Orchid", "I1");
    await venue(t, "Hidden", "I2", { status: "hidden" });
    await savePlacesOf(t, userId, [pin("Orchid", "I1"), pin("Hidden", "I2")]);
    await runLinkJobs(t);
    expect(brief(await allLinks(t))).toEqual(["matched", "matched"]);
    expect(await restrictedVenues(t)).toEqual([]);
  });

  it("keeps the record across a retry, and follows an edited id", async () => {
    const { t, mine, theirs } = await twoSaves();
    await t.run((ctx) => ctx.db.delete(theirs));
    await reconcile(t, theirs);
    const before = await restrictedVenues(t);
    await edit(t, mine, { status: "processing" });
    await runLinkJobs(t);
    expect(await allLinks(t)).toEqual([]);
    await edit(t, mine, { status: "ready" });
    await runLinkJobs(t);
    expect(await restrictedVenues(t)).toEqual(before);
    await edit(t, mine, holding(pin("Lotus", "I78")));
    await runLinkJobs(t);
    expect(await refs(t)).toEqual(["I77", "I78"]);
    await sweepVenues(t);
    expect(await refs(t)).toEqual(["I78"]);
  });

  it("shares a record between two repeats in one save", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await savePlacesOf(t, userId, [pin("Orchid", "I1"), pin("Orchid", "I1")]);
    await runLinkJobs(t);
    expect(brief(await allLinks(t))).toEqual([
      "candidate shared",
      "candidate shared",
    ]);
    expect(await refs(t)).toEqual(["I1"]);
  });
});

describe("eligibility is decided for each place first", () => {
  const far = { lat: SPOT.lat + 0.05 };
  const ineligible: [string, ReturnType<typeof pin>[], string[]][] = [
    ["an address", [pin("Rua Augusta 24", "I77")], ["excluded address"]],
    [
      "a sensitive place",
      [pin("Clinic", "I77", { category: "Hospital" })],
      ["excluded sensitive"],
    ],
    ["a city", [pin("Lisbon", "I77")], ["excluded locality"]],
    ["a malformed id", [pin("Orchid", "I77 or so")], ["missing_id"]],
    ["no id", [pin("Orchid")], ["missing_id"]],
    [
      "one id for two names",
      [pin("Orchid", "I77"), pin("Lotus", "I77")],
      ["ambiguous save_conflict", "ambiguous save_conflict"],
    ],
    [
      "one id for two branches",
      [pin("Orchid", "I77"), pin("Orchid", "I77", far)],
      ["ambiguous save_conflict", "ambiguous save_conflict"],
    ],
    [
      "one id that is sensitive under the same name",
      [pin("Orchid", "I77"), pin("Orchid", "I77", { category: "School" })],
      ["ambiguous save_conflict", "excluded sensitive"],
    ],
    [
      "one id that is also an address",
      [pin("Orchid", "I77"), pin("Rua Augusta 24", "I77")],
      ["ambiguous save_conflict", "excluded address"],
    ],
  ];

  it.each(ineligible)(
    "keeps %s private, even when another save shares its id",
    async (_name, placePins, expected) => {
      const t = newConvexTest();
      const ana = await signedInUser(t);
      const ben = await signedInUser(t);
      const itemId = await savePlacesOf(t, ana.userId, placePins);
      await runLinkJobs(t);
      expect(brief(await linksOfSave(t, itemId))).toEqual(expected);
      expect(await restrictedVenues(t)).toEqual([]);
      const other = await savePlacesOf(t, ben.userId, [pin("Orchid", "I77")]);
      await runLinkJobs(t);
      await audit(t);
      expect(brief(await linksOfSave(t, other))).toEqual(["candidate shared"]);
      expect(brief(await linksOfSave(t, itemId))).toEqual(expected);
    },
  );

  it.each([
    "Flat B, 12 Elm Road",
    "Rua Augusta 24 r/c",
    "1-2-3 Shibuya",
    "The Old Rectory, Church Lane",
    "Casa Flor, Rua do Sol",
    "Haus Linde, Gartenstraße",
    "Haus Linde, Gartenstr.",
    "The Old Rectory, Church Lane Oxford",
    "Casa Flor, R. do Sol",
    "Casa Sol, C/ Mayor",
  ])("keeps %s private when Apple does not call it a venue", async (name) => {
    const t = newConvexTest();
    const ana = await signedInUser(t);
    const ben = await signedInUser(t);
    const home = await savePlacesOf(t, ana.userId, [pin(name, "I77")]);
    const paired = await savePlacesOf(t, ana.userId, [pin(name, "I77")], {
      places: [name.split(",")[0]],
    });
    await runLinkJobs(t);
    expect((await preview(t)).saves.newVenues).toBe(0);
    expect(await restrictedVenues(t)).toEqual([]);
    await savePlacesOf(t, ben.userId, [pin("Orchid", "I77")]);
    await runLinkJobs(t);
    expect((await audit(t)).repairs.repairedSaves).toBe(0);
    for (const itemId of [home, paired])
      for (const link of await linksOfSave(t, itemId))
        expect(link.restrictedVenueId).toBeUndefined();
    expect(await refs(t)).toEqual(["I77"]);
  });

  it("shares a venue that Apple names, whatever its label holds", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await savePlacesOf(t, userId, [
      pin("Ramiro, Av. Almirante Reis 1", "I1", { category: "Restaurant" }),
      pin("Orchid, Alfama", "I2"),
      pin("Orchid, St. Louis", "I3"),
      pin("Avó Gina", "I4"),
      pin("Street Food Market", "I5"),
    ]);
    await runLinkJobs(t);
    expect((await refs(t)).sort()).toEqual(["I1", "I2", "I3", "I4", "I5"]);
  });

  it("lets go of a record when a link starts to read like an address", async () => {
    const { t, mine } = await twoSaves();
    await edit(t, mine, holding(pin("Orchid, 12 Elm Road", "I77")));
    await runLinkJobs(t);
    expect(brief(await linksOfSave(t, mine))).toEqual(["candidate"]);
    expect((await audit(t)).readiness.ready).toBe(true);
  });

  it("keeps a name and a removed place private", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    const itemId = await savePlacesOf(t, userId, [pin("Gone", "I8")], {
      places: ["Gone", "Name only"],
    });
    vi.setSystemTime(Date.now() + 1000);
    await t.run((ctx) =>
      ctx.db.insert("placeRemovals", {
        userId,
        name: "Gone",
        city: "Lisbon",
        ...SPOT,
        appleId: "I8",
      }),
    );
    await runLinkJobs(t);
    expect(brief(await linksOfSave(t, itemId))).toEqual([
      "excluded removed",
      "name_only",
    ]);
    expect(await restrictedVenues(t)).toEqual([]);
  });

  it("shares only the eligible places of a mixed save", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await venue(t, "Elsewhere", "I5", { city: "Porto" });
    await insertPlace(t, "Twin", { ...SPOT, appleId: "I6" });
    await insertPlace(t, "Twin", { ...SPOT, appleId: "I6" });
    const itemId = await savePlacesOf(t, userId, [
      pin("Orchid", "I1"),
      pin("Rua Augusta 24", "I2"),
      pin("Clinic", "I3", { category: "Hospital" }),
      pin("Lotus", "I4"),
      pin("Elsewhere", "I5"),
      pin("Twin", "I6"),
      pin("No id"),
    ]);
    await runLinkJobs(t);
    expect(brief(await linksOfSave(t, itemId))).toEqual([
      "candidate shared",
      "excluded address",
      "excluded sensitive",
      "candidate shared",
      "ambiguous city_conflict",
      "ambiguous catalog_duplicate",
      "missing_id",
    ]);
    expect(await refs(t)).toEqual(["I1", "I4"]);
  });

  it("lets go of a place that stops being eligible", async () => {
    const { t, mine, theirs } = await twoSaves();
    await edit(t, mine, holding(pin(SECRET, "I77", { category: "Hospital" })));
    await runLinkJobs(t);
    expect(brief(await linksOfSave(t, mine))).toEqual(["excluded sensitive"]);
    expect(brief(await linksOfSave(t, theirs))).toEqual(["candidate shared"]);
  });
});

describe("a verified venue takes over", () => {
  const editor = internal.placeEditor;

  async function byEditor(t: TestBackend) {
    const draft = {
      name: "Orchid Tea Room",
      ...SPOT,
      cityId: await seedLisbon(t),
      address: "Largo Inventado 1",
      neighborhood: null,
      postalCode: null,
      kind: "coffee" as const,
      type: null,
      cuisine: null,
      sourceUrl: "https://orchid.example/visit",
      appleId: "I77",
    };
    const { confirmation } = await t.query(editor.previewVenue, { draft });
    await t.mutation(editor.createVenue, {
      draft,
      confirmation: confirmation ?? "",
    });
  }

  const byImport = (t: TestBackend) =>
    t.mutation(internal.places.storeCatalog, {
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

  it.each([
    ["an editor", byEditor],
    ["an import", byImport],
  ])(
    "from %s, moves every link to the one venue and drops the record",
    async (_name, associate) => {
      const { t } = await twoSaves();
      const before = await allLinks(t);
      await associate(t);
      expect((await audit(t)).venues.verifiedRestrictedVenues).toBe(1);
      const [place, ...more] = await t.run((ctx) =>
        ctx.db.query("places").collect(),
      );
      expect(more).toEqual([]);
      const after = await allLinks(t);
      expect(after.map(({ _id, name }) => [_id, name])).toEqual(
        before.map(({ _id, name }) => [_id, name]),
      );
      for (const link of after) {
        expect(link).toMatchObject({
          resolution: "matched",
          placeId: place._id,
        });
        expect(link.restrictedVenueId).toBeUndefined();
      }
      await sweepVenues(t);
      expect(await restrictedVenues(t)).toEqual([]);
      expect((await audit(t)).readiness).toMatchObject({
        ready: true,
        investigate: [],
      });
    },
  );

  it("never shares again once a new save finds the verified venue", async () => {
    const { t, ana } = await twoSaves();
    const placeId = await venue(t, "Orchid", "I77");
    const late = await savePlacesOf(t, ana.userId, [pin("Orchid", "I77")]);
    await runLinkJobs(t);
    expect(await linksOfSave(t, late)).toMatchObject([{ placeId }]);
    expect(await refs(t)).toEqual(["I77"]);
  });

  it("keeps the private link when the venue contradicts the save", async () => {
    const { t } = await twoSaves();
    await venue(t, "Orchid", "I77", { lat: SPOT.lat + 0.05 });
    await audit(t);
    await sweepVenues(t);
    expect(brief(await allLinks(t))).toEqual([
      "ambiguous point_conflict",
      "ambiguous point_conflict",
    ]);
    expect(await restrictedVenues(t)).toEqual([]);
  });

  it("shares a record again when the venue and its id are gone", async () => {
    const { t } = await twoSaves();
    const placeId = await venue(t, "Orchid", "I77");
    await audit(t);
    await sweepVenues(t);
    await t.run(async (ctx) => {
      for (const ref of await ctx.db.query("placeProviderRefs").collect())
        await ctx.db.delete(ref._id);
      await ctx.db.delete(placeId);
    });
    await audit(t);
    expect(brief(await allLinks(t))).toEqual([
      "candidate shared",
      "candidate shared",
    ]);
    expect(await refs(t)).toEqual(["I77"]);
  });
});

describe("the last link", () => {
  it("leaves the record until the sweep, which needs no control", async () => {
    const { t, ana, ben, mine, theirs } = await twoSaves();
    controls("", "", "");
    await ana.t.mutation(api.items.deleteItem, { id: mine });
    await sweepVenues(t);
    expect(await refs(t)).toEqual(["I77"]);
    await ben.t.mutation(api.items.deleteItem, { id: theirs });
    expect(await allLinks(t)).toEqual([]);
    expect(await refs(t)).toEqual(["I77"]);
    await sweepVenues(t);
    expect(await restrictedVenues(t)).toEqual([]);
  });

  it("goes with a deleted account, and late work brings nothing back", async () => {
    const { t, ana, ben, mine, theirs } = await twoSaves();
    await ana.t.mutation(api.users.deleteCurrentUserAccount, {});
    for (let i = 0; i < 5; i++)
      await t.mutation(internal.users.processAccountDeletion, {
        userId: ana.userId,
      });
    await sweepVenues(t);
    expect(await allLinks(t)).toMatchObject([{ userId: ben.userId }]);
    expect(await refs(t)).toEqual(["I77"]);
    await t.run((ctx) => ctx.db.patch(ben.userId, { deleting: true }));
    await reconcile(t, theirs);
    await sweepVenues(t);
    for (const itemId of [mine, theirs, theirs]) await reconcile(t, itemId);
    expect(await allLinks(t)).toEqual([]);
    expect(await restrictedVenues(t)).toEqual([]);
  });

  it("sweeps every page and spares each record in use", async () => {
    const { t } = await twoSaves();
    await t.run(async (ctx) => {
      for (let i = 0; i < 150; i++)
        await ctx.db.insert("restrictedVenues", {
          provider: "apple",
          ref: `IDLE${i}`,
        });
    });
    await sweepVenues(t);
    const next = await t.run(async (ctx) =>
      (await ctx.db.system.query("_scheduled_functions").collect()).find(
        ({ name }) => name.includes("sweepVenues"),
      ),
    );
    const [{ cursor }] = next!.args as [{ cursor: string }];
    await sweepVenues(t, cursor);
    expect(await refs(t)).toEqual(["I77"]);
  });
});

describe("the control turns off again", () => {
  it("creates nothing new, and loses no link", async () => {
    const { t, ana, mine } = await twoSaves();
    const before = await allLinks(t);
    controls("true", "true", "");
    await expect(start(t)).rejects.toThrow("must all be true");
    const known = await savePlacesOf(t, ana.userId, [pin("Again", "I77")]);
    const fresh = await savePlacesOf(t, ana.userId, [pin("Lotus", "I78")]);
    await runLinkJobs(t);
    await reconcile(t, mine);
    const report = await audit(t);
    expect(report.readiness).toMatchObject({ ready: true, investigate: [] });
    expect(report.repairs.repairedSaves).toBe(0);
    expect((await allLinks(t)).slice(0, 2)).toEqual(before);
    expect(brief(await linksOfSave(t, known))).toEqual(["candidate shared"]);
    expect(brief(await linksOfSave(t, fresh))).toEqual(["candidate"]);
    expect(await refs(t)).toEqual(["I77"]);
    controls("true", "true");
    expect((await audit(t)).repairs.repairedSaves).toBe(1);
    expect(brief(await linksOfSave(t, fresh))).toEqual(["candidate shared"]);
  });
});

describe("candidates that are already stored", () => {
  it("join one record in the daily audit, once", async () => {
    controls("true", "", "");
    const { t } = await twoSaves();
    const before = await allLinks(t);
    controls("true", "", "true");
    expect((await audit(t, { readOnly: true })).saves.catalogChangedSaves).toBe(
      2,
    );
    expect(await allLinks(t)).toEqual(before);
    expect(await restrictedVenues(t)).toEqual([]);
    expect((await audit(t)).repairs.repairedSaves).toBe(2);
    const [shared] = await restrictedVenues(t);
    const after = await allLinks(t);
    expect(after).toEqual(
      before.map((link) => ({ ...link, restrictedVenueId: shared._id })),
    );
    vi.setSystemTime(Date.now() + 1000);
    const again = await audit(t);
    expect(again.repairs.repairedSaves).toBe(0);
    expect(again.links.restrictedVenueLinks).toBe(2);
    expect(await allLinks(t)).toEqual(after);
  });
});

describe("older saves", () => {
  async function history() {
    const t = newConvexTest();
    const people = [await signedInUser(t), await signedInUser(t)];
    await asHistory(async () => {
      for (let i = 0; i < 24; i++)
        await savePlacesOf(t, people[i % 2].userId, [
          pin("Orchid", `I${i % 5}`),
          pin("Rua Augusta 24", "I99"),
        ]);
    });
    return { t, people };
  }

  it.each(["", "true"])(
    "are previewed without a write while the control is %j",
    async (value) => {
      const { t } = await history();
      controls(value, "", value);
      for (const pageSize of [1, 7, 100]) {
        const { saves } = await preview(t, { pageSize });
        expect(saves).toMatchObject({ newVenues: 5, inserts: 48 });
      }
      expect(await restrictedVenues(t)).toEqual([]);
      expect(await allLinks(t)).toEqual([]);
    },
  );

  it("share one record for each id, and a replay writes nothing", async () => {
    const { t } = await history();
    const { saves } = await preview(t);
    const run = await backfill(t);
    expect(run.state).toBe("finished");
    expect(run.passes[0].counts).toEqual(saves);
    expect(run.passes.at(-1)!.counts.newVenues).toBe(0);
    expect((await refs(t)).sort()).toEqual(["I0", "I1", "I2", "I3", "I4"]);
    expect((await verify(t)).complete).toBe(true);
    const state = [await restrictedVenues(t), await allLinks(t)];
    vi.setSystemTime(Date.now() + 1000);
    expect((await backfill(t)).passes.map(writes)).toEqual([0, 0]);
    await audit(t);
    await sweepVenues(t);
    expect([await restrictedVenues(t), await allLinks(t)]).toEqual(state);
  });

  it("share with a save made during the run", async () => {
    const { t, people } = await history();
    await start(t);
    await runBatches(t);
    await savePlacesOf(t, people[0].userId, [pin("New", "I4"), pin("B", "I7")]);
    await runLinkJobs(t);
    await sweepVenues(t);
    await resume(t);
    expect((await settleRun(t)).state).toBe("finished");
    expect((await refs(t)).sort()).toEqual([
      "I0",
      "I1",
      "I2",
      "I3",
      "I4",
      "I7",
    ]);
    expect((await verify(t)).complete).toBe(true);
  });

  it("stop when the control turns off, and are not called complete", async () => {
    const { t } = await history();
    await start(t);
    await runBatches(t);
    await resume(t);
    controls("true", "true", "");
    const before = await allLinks(t);
    expect(await runBatches(t)).toMatchObject({ pause: "switched_off" });
    expect(await allLinks(t)).toEqual(before);
    expect((await verify(t)).complete).toBe(false);
  });
});

describe("the audits", () => {
  type Setup = Awaited<ReturnType<typeof twoSaves>>;
  const change = async (
    { t }: Setup,
    fields: Partial<Doc<"savePlaceLinks">>,
  ) => {
    const [link] = await allLinks(t);
    await t.run((ctx) => ctx.db.patch(link._id, fields));
  };
  const add = ({ t }: Setup, ref: string) =>
    t.run((ctx) =>
      ctx.db.insert("restrictedVenues", { provider: "apple", ref }),
    );

  const errors: [string, string, (setup: Setup) => Promise<unknown>][] = [
    [
      "a second record for one id",
      "venues.duplicateRestrictedVenues",
      (setup) => add(setup, "I77"),
    ],
    [
      "a record that is gone",
      "links.danglingVenueLinks",
      async ({ t }) => {
        const [shared] = await restrictedVenues(t);
        await t.run((ctx) => ctx.db.delete(shared._id));
      },
    ],
    [
      "the record of another id",
      "links.inconsistentLinks",
      async (setup) =>
        change(setup, { restrictedVenueId: await add(setup, "I1") }),
    ],
    [
      "a record on a place that is not eligible",
      "links.inconsistentLinks",
      (setup) => change(setup, { resolution: "missing_id" }),
    ],
  ];

  it.each(errors)("catch %s, and repair it", async (_name, blocking, plant) => {
    const setup = await twoSaves();
    const { t } = setup;
    await plant(setup);
    const report = await audit(t);
    expect(report.readiness.blocking).toContain(blocking);
    await sweepVenues(t);
    expect((await audit(t)).readiness).toMatchObject({
      ready: true,
      blocking: [],
    });
    expect(await refs(t)).toEqual(["I77"]);
    const [shared] = await restrictedVenues(t);
    for (const link of await allLinks(t))
      expect(link.restrictedVenueId).toBe(shared._id);
  });

  it("log and report counts only", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await asHistory(() => savePlacesOf(t, userId, [pin(SECRET, "I-PRIVATE")]));
    const reports = [await preview(t), await backfill(t), await verify(t)];
    const [shared] = await restrictedVenues(t);
    await t.run(async (ctx) => {
      for (const link of await ctx.db.query("savePlaceLinks").collect())
        await ctx.db.delete(link._id);
    });
    await sweepVenues(t);
    expect(logs.some((line) => line.includes("restricted_venues_swept"))).toBe(
      true,
    );
    const { _id: _run, ...run } = reports[1] as Doc<"savePlaceLinkRuns">;
    const text = JSON.stringify([reports[0], run, reports[2], logs]);
    for (const value of [SECRET, "I-PRIVATE", shared._id, userId])
      expect(text).not.toContain(value);
  });
});

describe("nothing public", () => {
  const PRIVATE_READERS = [
    "model/restrictedVenues.ts",
    "model/savePlaceLinks.ts",
    "model/savePlaceLinkAudit.ts",
    "model/savePlaceBackfill.ts",
    "savePlaceLinks.ts",
    "schema.ts",
  ];
  const root = fileURLToPath(new URL(".", import.meta.url));
  const source = (path: string) => readFileSync(`${root}/${path}`, "utf8");

  it("names the record outside the link writer, its audits and jobs", () => {
    const files = readdirSync(root, { recursive: true, encoding: "utf8" });
    const named = files.filter(
      (path) =>
        path.endsWith(".ts") &&
        !path.includes("_generated") &&
        !path.includes(".test.") &&
        /restrictedVenue/i.test(source(path)),
    );
    expect(named.sort()).toEqual([...PRIVATE_READERS].sort());
    for (const path of PRIVATE_READERS)
      expect(source(path)).not.toMatch(
        /= (query|mutation|action|httpAction)\(/,
      );
  });
});
