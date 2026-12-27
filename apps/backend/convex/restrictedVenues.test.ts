import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { seedLisbon } from "./placeImportPreview.test.helpers";
import { insertPlace } from "./placeRefs.test.helpers";
import type { EVIDENCE } from "./model/restrictedVenues";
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
  cafe,
  confirmation,
  confirmed,
  linkJobs,
  linksOfSave,
  pin,
  reconcile,
  runLinkJobs,
  saveConfirmed,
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
  ...confirmed(...placePins),
});

async function twoSaves() {
  const t = newConvexTest();
  const ana = await signedInUser(t);
  const ben = await signedInUser(t);
  const mine = await saveConfirmed(t, ana.userId, [cafe(SECRET, "I77")]);
  const theirs = await saveConfirmed(t, ben.userId, [cafe("Orchid", "I77")]);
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
    await saveConfirmed(t, userId, [
      cafe("Orchid", "I1"),
      cafe("Hidden", "I2"),
    ]);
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
    await edit(t, mine, holding(cafe("Lotus", "I78")));
    await runLinkJobs(t);
    expect(await refs(t)).toEqual(["I77", "I78"]);
    await sweepVenues(t);
    expect(await refs(t)).toEqual(["I78"]);
  });

  it("shares a record between two repeats in one save", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await saveConfirmed(t, userId, [
      cafe("Orchid", "I1"),
      cafe("Orchid", "I1"),
    ]);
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
    ["an address", [cafe("Rua Augusta 24", "I77")], ["excluded address"]],
    [
      "a sensitive place",
      [pin("Clinic", "I77", { category: "Hospital" })],
      ["excluded sensitive"],
    ],
    ["a city", [cafe("Lisbon", "I77")], ["excluded locality"]],
    ["a malformed id", [cafe("Orchid", "I77 or so")], ["missing_id"]],
    ["no id", [pin("Orchid")], ["missing_id"]],
    [
      "one id for two names",
      [cafe("Orchid", "I77"), cafe("Lotus", "I77")],
      ["ambiguous save_conflict", "ambiguous save_conflict"],
    ],
    [
      "one id for two branches",
      [cafe("Orchid", "I77"), cafe("Orchid", "I77", far)],
      ["ambiguous save_conflict", "ambiguous save_conflict"],
    ],
    [
      "one id that is sensitive under the same name",
      [cafe("Orchid", "I77"), pin("Orchid", "I77", { category: "School" })],
      ["ambiguous save_conflict", "excluded sensitive"],
    ],
    [
      "one id that is also an address",
      [cafe("Orchid", "I77"), cafe("Rua Augusta 24", "I77")],
      ["ambiguous save_conflict", "excluded address"],
    ],
  ];

  it.each(ineligible)(
    "keeps %s private, even when another save shares its id",
    async (_name, placePins, expected) => {
      const t = newConvexTest();
      const ana = await signedInUser(t);
      const ben = await signedInUser(t);
      const itemId = await saveConfirmed(t, ana.userId, placePins);
      await runLinkJobs(t);
      expect(brief(await linksOfSave(t, itemId))).toEqual(expected);
      expect(await restrictedVenues(t)).toEqual([]);
      const other = await saveConfirmed(t, ben.userId, [cafe("Orchid", "I77")]);
      await runLinkJobs(t);
      await audit(t);
      expect(brief(await linksOfSave(t, other))).toEqual(["candidate shared"]);
      expect(brief(await linksOfSave(t, itemId))).toEqual(expected);
    },
  );

  const orchid = cafe("Orchid", "I77");
  const machine = pin("Orchid", "I77", { category: "ATM" });
  const evidence: [
    string,
    ReturnType<typeof pin>,
    ReturnType<typeof pin>[],
    keyof typeof EVIDENCE,
  ][] = [
    ["a named home", pin("Rose Cottage", "I77"), [], "category_missing"],
    [
      "a home that Apple's nearest venue was offered for",
      pin("Rose Cottage", "I77"),
      [orchid],
      "category_missing",
    ],
    [
      "a venue without a category",
      pin("Orchid", "I77"),
      [],
      "category_missing",
    ],
    [
      "a blank category",
      pin("Orchid", "I77", { category: "  " }),
      [],
      "category_missing",
    ],
    ["a category nobody confirmed", orchid, [], "category_untrusted"],
    [
      "a home that a client calls a restaurant",
      pin("The Old Rectory", "I77", { category: "Restaurant" }),
      [],
      "category_untrusted",
    ],
    [
      "a category that a correction changed",
      pin("Orchid", "I77", { category: "Museum" }),
      [orchid],
      "category_untrusted",
    ],
    [
      "a category confirmed for the id before a correction",
      orchid,
      [cafe("Orchid", "I76")],
      "category_untrusted",
    ],
    [
      "an address written over a confirmed venue",
      cafe("Flat B, 12 Elm Road", "I77"),
      [orchid],
      "category_untrusted",
    ],
    [
      "a home written over a confirmed venue",
      cafe("Rose Cottage", "I77"),
      [orchid],
      "category_untrusted",
    ],
    [
      "a confirmed venue moved elsewhere",
      cafe("Orchid", "I77", far),
      [orchid],
      "category_untrusted",
    ],
    [
      "a hospital that a client calls a cafe",
      orchid,
      [pin("Orchid", "I77", { category: "Hospital" })],
      "category_untrusted",
    ],
    [
      "a confirmed category that is not on the list",
      machine,
      [machine],
      "category_not_eligible",
    ],
    [
      "a note as an id",
      cafe("Orchid", "private_note"),
      [],
      "category_untrusted",
    ],
    ["dots as an id", cafe("Orchid", "..."), [], "category_untrusted"],
  ];

  async function staysPrivate(
    placePins: ReturnType<typeof pin>[],
    fields: Partial<Doc<"items">>,
    counter: keyof typeof EVIDENCE,
  ) {
    const t = newConvexTest();
    const ana = await signedInUser(t);
    const ben = await signedInUser(t);
    const appleId = placePins[0].appleId ?? "I77";
    const older = await asHistory(() =>
      savePlacesOf(t, ana.userId, placePins, fields),
    );
    const { saves } = await preview(t);
    expect(saves).toMatchObject({
      links_candidate: placePins.length,
      candidates_confirmed: 0,
      newVenues: 0,
    });
    expect(saves[`candidates_${counter}`]).toBeGreaterThan(0);
    expect((await backfill(t)).state).toBe("finished");
    const live = await savePlacesOf(t, ana.userId, placePins, fields);
    await runLinkJobs(t);
    expect((await audit(t)).repairs.repairedSaves).toBe(0);
    expect(await restrictedVenues(t)).toEqual([]);
    await saveConfirmed(t, ben.userId, [cafe("Orchid", appleId)]);
    await runLinkJobs(t);
    expect((await audit(t)).repairs.repairedSaves).toBe(0);
    expect(await refs(t)).toEqual([appleId]);
    for (const itemId of [older, live])
      expect(
        (await linksOfSave(t, itemId))
          .filter((link) => link.appleId !== undefined)
          .map((link) => [link.resolution, link.restrictedVenueId]),
      ).toEqual(placePins.map(() => ["candidate", undefined]));
    expect((await verify(t)).complete).toBe(true);
  }

  it.each(evidence)(
    "keeps %s private on every path",
    async (_name, place, known, counter) => {
      await staysPrivate([place], confirmed(...known), counter);
    },
  );

  const cottage = cafe("Rose Cottage", "I77");
  const LONG = "The Blue Garden ".repeat(5);
  const longHotel = pin(`${LONG}Hotel`, "I77", { category: "Hotel" });
  const near = { lat: SPOT.lat + 0.001 };
  const beyond = { lat: SPOT.lat + 0.005 };
  const clue = (location: string) => ({
    placeLocations: [{ name: "Rose Cottage", location }],
    confirmedPlaces: confirmation(cottage, { streets: ["Mill Lane"] }),
  });
  const contradicted: [
    string,
    ReturnType<typeof pin>,
    Partial<Doc<"items">>,
  ][] = [
    [
      "a label with an address after the name",
      cottage,
      { places: ["Rose Cottage, 12 Elm Street"] },
    ],
    [
      "a label with a street after the name",
      cottage,
      { places: ["Rose Cottage, Elm Street"] },
    ],
    [
      "a map label with an address",
      cottage,
      {
        intents: [
          {
            kind: "open_maps",
            value: "Rose Cottage, 12 Elm Street",
            label: "",
          },
        ],
      },
    ],
    [
      "a label with an address that has no comma",
      cottage,
      { places: ["12 Elm Street Rose Cottage"] },
    ],
    [
      "a second label with an address",
      cottage,
      { places: ["Rose Cottage", "Rose Cottage (12 Elm Street)"] },
    ],
    [
      "a label with an address too long to compare whole",
      cottage,
      { places: [`${"Lovely ".repeat(12)}Rose Cottage Rua das Flores`] },
    ],
    ...[
      "Rose Cottage Elm Street Lisbon",
      "Rose Cottage Rua das Flores, Lisbon",
      "Rose Cottage / Elm Street / Lisbon",
      "Rose Cottage · Rua das Flores · Lisbon",
      "Rose Cottage @ Rua das Flores",
      "Rose Cottage Porto",
      "Rose Cottage，花通り",
      "Rose Cottage، شارع الورد",
      "Rose Cottage 三丁目",
      "Rose Kottage, 12 Elm Street",
    ].map((label): (typeof contradicted)[number] => [
      `a second label ${label}`,
      cottage,
      { places: ["Rose Cottage", label] },
    ]),
    [
      "a street number written another way",
      cottage,
      {
        placeLocations: [{ name: "Rose Cottage", location: "7-1 Mill Lane" }],
        confirmedPlaces: confirmation(cottage, { streets: ["71 Mill Lane"] }),
      },
    ],
    ["a street name before a city", cafe("Elm Street, Lisbon", "I77"), {}],
    ["a name that is only a street", cafe("Elm Street", "I77"), {}],
    ["a name that starts with a flat", cafe("14-B Rose Lodge", "I77"), {}],
    ["a clue with another street", cottage, clue("Elm Street, Lisbon")],
    ["a clue with another number", cottage, clue("12 Mill Lane")],
    ["a clue with another city", cottage, clue("Mill Lane, Porto")],
    [
      "a second label that differs after the first 80 characters",
      longHotel,
      { places: [`${LONG}Hotel`, `${LONG}Residence`] },
    ],
    [
      "a map label that differs after the first 80 characters",
      longHotel,
      {
        intents: [
          { kind: "open_maps", label: "Map", value: `${LONG}Residence` },
        ],
      },
    ],
    [
      "a label whose shortened name is part of the venue's",
      cafe(`${"The Blue Garden ".repeat(4)}Hotel Annex`, "I77"),
      { places: [`${"The. Blue. Garden. ".repeat(4)}Hotel Residence, Lisbon`] },
    ],
    [
      "a clue for a name that differs after the first 80 characters",
      longHotel,
      {
        placeLocations: [{ name: `${LONG}Residence`, location: "Elm Street" }],
      },
    ],
    [
      "a region that differs after the first 80 characters",
      cottage,
      {
        ...clue(`${"Old ".repeat(21)}North`),
        confirmedPlaces: confirmation(cottage, {
          regions: [`${"Old ".repeat(21)}South`],
        }),
      },
    ],
    [
      "a street that differs after the first 80 characters",
      cottage,
      {
        ...clue(`${"Old ".repeat(21)}North Road`),
        confirmedPlaces: confirmation(cottage, {
          streets: [`${"Old ".repeat(21)}South Road`],
        }),
      },
    ],
    [
      "a venue in another city whose district has the name of this one",
      cottage,
      {
        confirmedPlaces: confirmation(cottage, {
          city: "Porto",
          district: "Lisbon",
        }),
      },
    ],
    [
      "a venue whose district is another city of the save",
      cottage,
      {
        cities: ["Lisbon", "Porto"],
        confirmedPlaces: confirmation(cottage, { district: "Porto" }),
      },
    ],
    [
      "a pin moved a little",
      cafe("Rose Cottage", "I77", near),
      confirmed(cottage),
    ],
    [
      "a pin moved away from what Apple found",
      cafe("Rose Cottage", "I77", beyond),
      {
        confirmedPlaces: confirmation(
          cafe("Rose Cottage", "I77", beyond),
          SPOT,
        ),
      },
    ],
    [
      "a pin in another city now",
      cafe("Rose Cottage", "I77", { city: "Porto" }),
      { cities: ["Porto"], ...confirmed(cottage) },
    ],
    ["a pin with another name", cafe("Rose House", "I77"), confirmed(cottage)],
  ];

  it.each(contradicted)(
    "keeps %s private on every path",
    async (_name, place, fields) => {
      await staysPrivate(
        [place],
        { ...confirmed(place), ...fields },
        "category_untrusted",
      );
    },
  );

  it.each(["Hôspital", "Hospital Emergency", "Museum", " Cafe", undefined])(
    "keeps an id private when another pin calls it %j",
    async (category) => {
      const placePins = [
        cafe("Orchid", "I77"),
        pin("Orchid", "I77", { category }),
      ];
      await staysPrivate(
        placePins,
        confirmed(placePins[0]),
        "category_conflict",
      );
    },
  );

  it.each(["saved", "suggested", "dismissed"] as const)(
    "reads the full label that a %s place in a space keeps",
    async (status) => {
      const t = newConvexTest();
      const { userId } = await signedInUser(t);
      const join = (itemId: Id<"items">) =>
        t.run(async (ctx) => {
          const spaceId = await ctx.db.insert("spaces", {
            userId,
            name: "Trip",
            dynamic: false,
          });
          await ctx.db.insert("spaceItems", {
            userId,
            spaceId,
            itemId,
            status,
            intents: [
              {
                kind: "open_maps",
                value: "Rose Cottage, 12 Elm Street, Lisbon",
                label: "Map",
              },
            ],
          });
        });
      const older = await asHistory(() => saveConfirmed(t, userId, [cottage]));
      await join(older);
      expect((await preview(t)).saves).toMatchObject({
        candidates_category_untrusted: 1,
        newVenues: 0,
      });
      await backfill(t);
      const live = await saveConfirmed(t, userId, [cottage]);
      await join(live);
      await runLinkJobs(t);
      await audit(t);
      expect(await restrictedVenues(t)).toEqual([]);
    },
  );

  it.each([
    "Rose Cottage 12 Elm Street",
    "Rose Cottage Rua das Flores",
    "Rose Cottage / Elm Street",
  ])(
    "does not take %s for another venue when Apple found a neighbour",
    async (name) => {
      const neighbour = pin(name, "I2", { category: "Bakery" });
      const known = confirmed(cottage, { ...neighbour, category: "Cafe" });
      const t = newConvexTest();
      const { userId } = await signedInUser(t);
      const older = await asHistory(() =>
        saveConfirmed(t, userId, [cottage, neighbour], known),
      );
      expect((await preview(t)).saves).toMatchObject({
        candidates_confirmed: 0,
        newVenues: 0,
      });
      await backfill(t);
      await saveConfirmed(t, userId, [cottage, neighbour], confirmed(cottage));
      await runLinkJobs(t);
      await audit(t);
      expect(await restrictedVenues(t)).toEqual([]);
      expect(await linksOfSave(t, older)).toHaveLength(2);
    },
  );

  it.each(["The Rose Cottage", "Rose Cottage Cafe"])(
    "keeps %s private when a label gives its shorter name another street",
    async (name) => {
      const place = cafe(name, "I77");
      await staysPrivate(
        [place],
        { ...confirmed(place), places: [name, "Rose Cottage, Rua das Flores"] },
        "category_untrusted",
      );
    },
  );

  it("shares a venue named after its city beside a label for the city", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    await saveConfirmed(t, userId, [cafe("Lisbon Aquarium", "I77")], {
      places: ["Lisbon Aquarium", "Lisbon, Portugal"],
    });
    await runLinkJobs(t);
    expect(await refs(t)).toEqual(["I77"]);
  });

  it("shares a place beside another venue with a longer name and an address", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    const itemId = await saveConfirmed(
      t,
      userId,
      [cafe("Orchid", "I1"), cafe("Orchid Garden", "I2")],
      { places: ["Orchid", "Orchid Garden", "12 Elm Street"] },
    );
    await runLinkJobs(t);
    expect(brief(await linksOfSave(t, itemId))).toEqual([
      "candidate shared",
      "candidate shared",
      "excluded address",
    ]);
  });

  it("counts the category of a removed pin with the same id", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    const other = pin("Orchid Bar", "I77", { category: "Hôspital" });
    const itemId = await saveConfirmed(t, userId, [
      cafe("Orchid", "I77"),
      other,
    ]);
    vi.setSystemTime(Date.now() + 1000);
    await t.run((ctx) =>
      ctx.db.insert("placeRemovals", {
        userId,
        name: other.name,
        city: "Lisbon",
        ...SPOT,
      }),
    );
    await runLinkJobs(t);
    await audit(t);
    expect(await restrictedVenues(t)).toEqual([]);
    expect(
      (await linksOfSave(t, itemId)).map((link) => link.restrictedVenueId),
    ).toEqual([undefined, undefined]);
  });

  it("lets go of a shared record once another pin contradicts its category", async () => {
    const { t, mine, theirs } = await twoSaves();
    const { placePins = [] } = (await t.run((ctx) => ctx.db.get(mine)))!;
    await edit(t, mine, {
      placePins: [...placePins, pin(SECRET, "I77", { category: "Hôspital" })],
    });
    await runLinkJobs(t);
    expect(brief(await linksOfSave(t, mine))).toEqual([
      "candidate",
      "candidate",
    ]);
    expect(brief(await linksOfSave(t, theirs))).toEqual(["candidate shared"]);
  });

  it.each<[string, Partial<ReturnType<typeof cafe>>]>([
    ["moves the pin 556 m", { lat: SPOT.lat + 0.005 }],
    ["moves the pin a little", { lat: SPOT.lat + 0.0001 }],
    ["changes the city", { city: "Porto" }],
    ["changes the name", { name: "Orchid House" }],
  ])("forgets a confirmation when a correction %s", async (_name, change) => {
    const t = newConvexTest();
    const ana = await signedInUser(t, { pro: true });
    const original = cafe("Orchid", "I77");
    const itemId = await saveConfirmed(t, ana.userId, [original]);
    await runLinkJobs(t);
    expect(brief(await linksOfSave(t, itemId))).toEqual(["candidate shared"]);
    for (const place of [{ ...original, ...change }, original]) {
      const { version } = (await ana.t.query(api.placeCorrections.getPlaces, {
        itemId,
      }))!;
      await ana.t.mutation(api.placeCorrections.savePlaces, {
        itemId,
        version,
        places: [place],
      });
      const item = await t.run((ctx) => ctx.db.get(itemId));
      expect(item?.placePins).toMatchObject([place]);
      expect(item?.confirmedPlaces).toEqual([]);
      await runLinkJobs(t);
      expect(brief(await linksOfSave(t, itemId))).toEqual(["candidate"]);
      await sweepVenues(t);
      await audit(t);
      expect((await backfill(t)).state).toBe("finished");
      expect(brief(await linksOfSave(t, itemId))).toEqual(["candidate"]);
      expect(await restrictedVenues(t)).toEqual([]);
    }
  });

  it.each(["Hotel", "Store", "Restaurant"])(
    "shares one record for a confirmed %s across people and paths",
    async (category) => {
      const t = newConvexTest();
      const ana = await signedInUser(t);
      const ben = await signedInUser(t);
      const place = pin("Orchid", "I77", { category });
      const older = await asHistory(() =>
        saveConfirmed(t, ana.userId, [place]),
      );
      expect((await preview(t)).saves).toMatchObject({
        candidates_confirmed: 1,
        newVenues: 1,
      });
      expect((await backfill(t)).state).toBe("finished");
      const live = await saveConfirmed(t, ben.userId, [place]);
      const again = await saveConfirmed(t, ana.userId, [place]);
      await runLinkJobs(t);
      expect((await audit(t)).repairs.repairedSaves).toBe(0);
      const [shared, ...more] = await restrictedVenues(t);
      expect(more).toEqual([]);
      for (const itemId of [older, live, again])
        expect(await linksOfSave(t, itemId)).toMatchObject([
          { restrictedVenueId: shared._id },
        ]);
      expect(await t.run((ctx) => ctx.db.query("places").collect())).toEqual(
        [],
      );
    },
  );

  it("keeps two branches with one name as two records", async () => {
    const t = newConvexTest();
    const ana = await signedInUser(t);
    const ben = await signedInUser(t);
    const store = { category: "Store" };
    const branches = [
      pin("Orchid", "I1", store),
      pin("Orchid", "I2", { ...store, ...far }),
    ];
    const mine = await saveConfirmed(t, ana.userId, branches);
    const theirs = await saveConfirmed(t, ben.userId, [branches[1]]);
    await runLinkJobs(t);
    expect((await refs(t)).sort()).toEqual(["I1", "I2"]);
    const [first, second] = await linksOfSave(t, mine);
    const [other] = await linksOfSave(t, theirs);
    expect(first.restrictedVenueId).not.toBe(second.restrictedVenueId);
    expect(other.restrictedVenueId).toBe(second.restrictedVenueId);
  });

  it("reads a label that names another saved city as another branch", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    const itemId = await saveConfirmed(t, userId, [cafe("Orchid", "I1")], {
      cities: ["Lisbon", "Porto"],
      places: ["Orchid, Lisbon", "Orchid, Porto"],
    });
    await runLinkJobs(t);
    expect(brief(await linksOfSave(t, itemId))).toEqual([
      "candidate shared",
      "name_only",
    ]);
  });

  it("leaves the hotel that a person set for a trip in that trip", async () => {
    const t = newConvexTest();
    const ana = await signedInUser(t, { pro: true });
    const stay = { name: SECRET, ...SPOT };
    const tripId = await t.run((ctx) =>
      ctx.db.insert("tripPlans", {
        userId: ana.userId,
        city: "Lisbon",
        dayCount: 1,
        pace: "balanced",
        interests: [],
        stopCount: 0,
        savedCount: 0,
      }),
    );
    await ana.t.mutation(api.tripPlannerData.setTripStay, { tripId, stay });
    expect(await linkJobs(t)).toEqual([]);
    await audit(t);
    expect((await backfill(t)).state).toBe("finished");
    expect(await allLinks(t)).toEqual([]);
    expect(await restrictedVenues(t)).toEqual([]);
    expect((await t.run((ctx) => ctx.db.get(tripId)))?.stay).toEqual(stay);
  });

  it.each(["...", "private_note"])(
    "keeps the id %j from a correction private, whatever category it claims",
    async (appleId) => {
      const t = newConvexTest();
      const ana = await signedInUser(t, { pro: true });
      const itemId = await saveConfirmed(t, ana.userId, [
        cafe("Orchid", "I77"),
      ]);
      await runLinkJobs(t);
      const { version } = (await ana.t.query(api.placeCorrections.getPlaces, {
        itemId,
      }))!;
      await ana.t.mutation(api.placeCorrections.savePlaces, {
        itemId,
        version,
        places: [cafe("Orchid", appleId)],
      });
      expect(
        (await t.run((ctx) => ctx.db.get(itemId)))?.confirmedPlaces,
      ).toEqual([]);
      await runLinkJobs(t);
      await audit(t);
      await sweepVenues(t);
      expect(await linksOfSave(t, itemId)).toMatchObject([
        { appleId, corrected: true, resolution: "candidate" },
      ]);
      expect(await restrictedVenues(t)).toEqual([]);
      expect((await backfill(t)).state).toBe("finished");
      expect(await restrictedVenues(t)).toEqual([]);
      expect((await verify(t)).complete).toBe(true);
    },
  );

  it("keeps sharing a confirmed place that a correction leaves alone", async () => {
    const t = newConvexTest();
    const ana = await signedInUser(t, { pro: true });
    const kept = cafe("Orchid", "I77");
    const itemId = await saveConfirmed(t, ana.userId, [
      kept,
      cafe("Lotus", "I78"),
    ]);
    await runLinkJobs(t);
    const { version } = (await ana.t.query(api.placeCorrections.getPlaces, {
      itemId,
    }))!;
    await ana.t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version,
      places: [kept, cafe("Lily", "I79")],
    });
    await runLinkJobs(t);
    expect(brief(await linksOfSave(t, itemId))).toEqual([
      "candidate shared",
      "candidate",
    ]);
    await sweepVenues(t);
    expect(await refs(t)).toEqual(["I77"]);
  });

  it("lets go of a record once its evidence is gone", async () => {
    const { t, mine, theirs } = await twoSaves();
    await t.run((ctx) => ctx.db.patch(mine, { confirmedPlaces: [] }));
    expect((await verify(t)).saves.catalogChangedSaves).toBe(1);
    expect((await audit(t)).repairs.repairedSaves).toBe(1);
    expect(brief(await linksOfSave(t, mine))).toEqual(["candidate"]);
    expect(brief(await linksOfSave(t, theirs))).toEqual(["candidate shared"]);
    expect((await audit(t)).readiness.ready).toBe(true);
  });

  const HOSPITALS = [
    "Hospital",
    "hospital",
    " Hospital ",
    "HOSPITAL\u200b",
    "MKPOICategoryHospital",
  ];

  it.each(HOSPITALS)(
    "treats %j as sensitive on every path",
    async (category) => {
      const t = newConvexTest();
      const { userId } = await signedInUser(t);
      const clinic = pin("Orchid", "I1", { category });
      const alone = [clinic];
      const mixed = [clinic, cafe("Orchid", "I1")];
      const older = await asHistory(async () => [
        await saveConfirmed(t, userId, alone),
        await saveConfirmed(t, userId, mixed),
      ]);
      expect((await preview(t)).saves).toMatchObject({
        excluded_sensitive: 2,
        ambiguous_save_conflict: 1,
        links_candidate: 0,
        newVenues: 0,
      });
      await backfill(t);
      const live = [
        await saveConfirmed(t, userId, alone),
        await saveConfirmed(t, userId, mixed),
      ];
      await runLinkJobs(t);
      expect((await audit(t)).repairs.repairedSaves).toBe(0);
      for (const [first, second] of [older, live]) {
        expect(brief(await linksOfSave(t, first))).toEqual([
          "excluded sensitive",
        ]);
        expect(brief(await linksOfSave(t, second))).toEqual([
          "excluded sensitive",
          "ambiguous save_conflict",
        ]);
      }
      expect(await restrictedVenues(t)).toEqual([]);
      expect((await verify(t)).complete).toBe(true);
    },
  );

  it("keeps a name and a removed place private", async () => {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    const itemId = await saveConfirmed(t, userId, [cafe("Gone", "I8")], {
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
    const itemId = await saveConfirmed(t, userId, [
      cafe("Orchid", "I1"),
      cafe("Rua Augusta 24", "I2"),
      pin("Clinic", "I3", { category: "Hospital" }),
      cafe("Lotus", "I4"),
      cafe("Elsewhere", "I5"),
      cafe("Twin", "I6"),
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

  it("is searchable only once a public source lists the venue, and never as a pick", async () => {
    const { t, ben } = await twoSaves();
    const search = (text: string) =>
      ben.t.query(api.places.searchCatalog, { text });
    expect(await search("Orchid")).toEqual([]);
    expect(await search(SECRET)).toEqual([]);
    await byImport(t);
    await audit(t);
    expect(await search("Orchid")).toMatchObject([
      { name: "Orchid Tea Room", appleId: "I77" },
    ]);
    expect(JSON.stringify(await search("Orchid"))).not.toContain(SECRET);
    expect(await search(SECRET)).toEqual([]);
    expect(
      await t.run((ctx) => ctx.db.query("places").collect()),
    ).toMatchObject([{ status: "catalog" }]);
  });

  it("never shares again once a new save finds the verified venue", async () => {
    const { t, ana } = await twoSaves();
    const placeId = await venue(t, "Orchid", "I77");
    const late = await saveConfirmed(t, ana.userId, [cafe("Orchid", "I77")]);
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

  it("counts a record as verified only when one venue owns its id", async () => {
    const { t } = await twoSaves();
    const placeId = await insertPlace(t, "Orchid", { ...SPOT, appleId: "I77" });
    const other = await insertPlace(t, "Orchid", { ...SPOT, appleId: "I77" });
    const verified = async () =>
      (await audit(t, { readOnly: true })).venues.verifiedRestrictedVenues;
    expect(await verified()).toBe(0);
    await t.run((ctx) => ctx.db.delete(other));
    expect(await verified()).toBe(1);
    await t.run((ctx) => ctx.db.delete(placeId));
    expect(await verified()).toBe(0);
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
    const known = await saveConfirmed(t, ana.userId, [cafe("Again", "I77")]);
    const fresh = await saveConfirmed(t, ana.userId, [cafe("Lotus", "I78")]);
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
        await saveConfirmed(t, people[i % 2].userId, [
          cafe("Orchid", `I${i % 5}`),
          cafe("Rua Augusta 24", "I99"),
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
    await saveConfirmed(t, people[0].userId, [
      cafe("New", "I4"),
      cafe("B", "I7"),
    ]);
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
    await asHistory(() =>
      saveConfirmed(t, userId, [cafe(SECRET, "I-PRIVATE")]),
    );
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
    "model/savePlaceReverify.ts",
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
