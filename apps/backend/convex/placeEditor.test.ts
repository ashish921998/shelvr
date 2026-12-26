import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FunctionArgs } from "convex/server";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { rankCatalogCandidates } from "./model/catalogRanking";
import {
  type EditorialCandidate,
  readEditorialCandidates,
} from "./model/editorialCandidates";
import * as placeEditor from "./placeEditor";
import { LISBON_CITY, seedLisbon } from "./placeImportPreview.test.helpers";
import { importAll, named, venues } from "./placeImports.test.helpers";
import { hideRun, previewOf, run } from "./placeVisibility.test.helpers";
import { insertPlace, LISBON, store } from "./placeRefs.test.helpers";
import { newConvexTest, signedInUser, type TestBackend } from "./test.setup";

const editor = internal.placeEditor;
const SOURCE = "https://miradouro.example/visit";
const WORDS = {
  vibes: ["romantic"],
  occasions: ["sunset", "date_night"],
  groups: ["couple"],
  dayparts: ["evening"],
};
const DAY = 24 * 60 * 60_000;
const WHOLE = { pageSize: 100, maxPages: 1000 };

type Draft = FunctionArgs<typeof editor.previewVenue>["draft"];
type Facts = FunctionArgs<typeof editor.saveFacts>["facts"];
type Planning = Omit<
  FunctionArgs<typeof editor.savePlanning>,
  "placeId" | "revision"
>;

const draftIn = (cityId: Id<"cities">, fields: Partial<Draft> = {}): Draft => ({
  name: "Miradouro Sintético",
  ...LISBON,
  cityId,
  address: "Largo Inventado 1",
  neighborhood: "Graça",
  postalCode: null,
  kind: "activities",
  type: "viewpoint",
  cuisine: null,
  sourceUrl: SOURCE,
  ...fields,
});

const refusal = (...problems: string[]) => ({ kind: "refused", problems });

async function open(t: TestBackend, placeId: Id<"places">) {
  const venue = await t.query(editor.venue, { placeId });
  if (venue === null) throw new Error("No venue");
  return venue;
}

async function add(t: TestBackend, draft: Draft) {
  const { confirmation, problems } = await t.query(editor.previewVenue, {
    draft,
  });
  if (confirmation === undefined) throw new Error(problems.join());
  const outcome = await t.mutation(editor.createVenue, { draft, confirmation });
  if (outcome.kind !== "saved") throw new Error(outcome.kind);
  return outcome.venue;
}

async function saveFacts(
  t: TestBackend,
  placeId: Id<"places">,
  facts: Facts,
  sourceUrl = SOURCE,
) {
  const { revision } = await open(t, placeId);
  return await t.mutation(editor.saveFacts, {
    placeId,
    revision,
    sourceUrl,
    facts,
  });
}

async function plan(t: TestBackend, placeId: Id<"places">, change: Planning) {
  const { revision } = await open(t, placeId);
  return await t.mutation(editor.savePlanning, {
    placeId,
    revision,
    ...change,
  });
}

async function approve(t: TestBackend, placeId: Id<"places">) {
  const outcome = await plan(t, placeId, { words: WORDS, approved: true });
  if (outcome.kind !== "saved") throw new Error(JSON.stringify(outcome));
}

const read = (
  t: TestBackend,
  cityId: Id<"cities">,
  limit = 300,
): Promise<EditorialCandidate[]> =>
  t.run((ctx) => readEditorialCandidates(ctx, cityId, limit));

const names = async (t: TestBackend, cityId: Id<"cities">, limit?: number) =>
  (await read(t, cityId, limit)).map(({ place }) => place.name);

const patch = (
  t: TestBackend,
  placeId: Id<"places">,
  fields: Partial<Doc<"places">>,
) => t.run((ctx) => ctx.db.patch(placeId, fields));

const catalogVenue = (
  t: TestBackend,
  name: string,
  cityId: Id<"cities">,
  fields: Partial<Doc<"places">> = {},
) =>
  insertPlace(t, name, {
    status: "catalog",
    cityId,
    kind: "food",
    ...fields,
  });

const facts = (t: TestBackend, placeId: Id<"places">) =>
  t.run(async (ctx) =>
    Object.fromEntries(
      (
        await ctx.db
          .query("placeFieldSources")
          .withIndex("by_place_and_field", (q) => q.eq("placeId", placeId))
          .collect()
      ).map(({ field, source, locked, sourceUrl }) => [
        field,
        { source, locked, sourceUrl },
      ]),
    ),
  );

const editorFact = { source: "editor", locked: true, sourceUrl: SOURCE };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 25) });
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("access", () => {
  it("exposes nothing to a client", () => {
    const registered = Object.values(placeEditor) as {
      isInternal?: boolean;
      isPublic?: boolean;
    }[];
    expect(registered.length).toBeGreaterThan(8);
    for (const fn of registered) {
      expect(fn.isInternal).toBe(true);
      expect(fn.isPublic).toBeUndefined();
    }
  });

  it("logs no venue content", async () => {
    const t = newConvexTest();
    const { placeId } = await add(t, draftIn(await seedLisbon(t)));
    await approve(t, placeId);
    const lines = vi.mocked(console.log).mock.calls.flat().join("\n");
    expect(lines).toContain("place_editor_write");
    expect(lines).not.toMatch(/Miradouro|example|38\.72/);
  });
});

describe("a venue added by hand", () => {
  it("goes from an empty Lisbon to the planner's reader", async () => {
    const t = newConvexTest();
    const cityId = await seedLisbon(t);
    const [found] = await t.query(editor.cities, { name: "LISBOA" });
    expect(found).toMatchObject({ cityId, name: "Lisbon" });
    const venue = await add(t, draftIn(cityId));
    expect(venue).toMatchObject({
      visibility: "search",
      addedByHand: true,
      city: "Lisbon",
      timezone: LISBON_CITY.timezone,
      approved: false,
    });
    expect(await names(t, cityId)).toEqual([]);

    await saveFacts(t, venue.placeId, {
      operatingStatus: "open",
      hours: {
        weekly: [{ day: 5, ranges: [{ opens: 1080, closes: 1560 }] }],
      },
      price: {
        priceLevel: 1,
        costPerPerson: { min: 0, max: 0, currency: "EUR" },
      },
      visitMinutes: { min: 30, max: 60 },
    });
    await approve(t, venue.placeId);
    await plan(t, venue.placeId, { pick: true });

    const [candidate, ...rest] = await read(t, cityId);
    expect(rest).toEqual([]);
    expect(candidate).toMatchObject({
      place: { _id: venue.placeId, status: "catalog", cityId },
      details: { visitMinutes: { min: 30, max: 60 } },
      vibes: ["romantic"],
      occasions: ["date_night", "sunset"],
      groups: ["couple"],
      dayparts: ["evening"],
      isPick: true,
    });
    expect(candidate.place.pickedAt).toBeUndefined();
    expect(await facts(t, venue.placeId)).toEqual({
      identity: editorFact,
      point: editorFact,
      address: editorFact,
      type: editorFact,
      operatingStatus: editorFact,
      hours: editorFact,
      price: editorFact,
      attributes: editorFact,
    });
    const audit = await t.action(internal.placeImports.audit, WHOLE);
    expect(audit.readiness).toMatchObject({ ready: true, investigate: [] });
    expect(audit.venues.catalogVenuesAddedByHand).toBe(1);
  });

  it("shows in search at once and never on Discover", async () => {
    const t = newConvexTest();
    await add(t, draftIn(await seedLisbon(t)));
    const { t: person } = await signedInUser(t);
    const shown = await person.query(api.places.searchCatalog, {
      text: "miradouro",
    });
    expect(shown.map(({ name }) => name)).toEqual(["Miradouro Sintético"]);
    const box = { west: -10, south: 38, east: -9, north: 39 };
    expect(await person.query(api.places.inArea, { box })).toEqual({
      places: [],
      complete: true,
    });
  });

  it("needs the confirmation of exactly what was previewed", async () => {
    const t = newConvexTest();
    const cityId = await seedLisbon(t);
    const draft = draftIn(cityId);
    const { confirmation = "" } = await t.query(editor.previewVenue, { draft });
    expect(
      await t.mutation(editor.createVenue, { draft, confirmation: "" }),
    ).toEqual({ kind: "stale" });
    expect(
      await t.mutation(editor.createVenue, {
        draft: { ...draft, name: "Another" },
        confirmation,
      }),
    ).toEqual({ kind: "stale" });
    await catalogVenue(t, draft.name, cityId, { lat: 38.75 });
    expect(
      await t.mutation(editor.createVenue, { draft, confirmation }),
    ).toEqual({ kind: "stale" });
    expect(await venues(t)).toHaveLength(1);
  });

  it("is added once when the same request is sent again", async () => {
    const t = newConvexTest();
    const draft = draftIn(await seedLisbon(t));
    const { confirmation = "" } = await t.query(editor.previewVenue, { draft });
    const send = () => t.mutation(editor.createVenue, { draft, confirmation });
    expect((await send()).kind).toBe("saved");
    expect(await send()).toEqual(refusal("duplicate"));
    expect(await venues(t)).toHaveLength(1);
  });

  it.each([
    ["the same venue", { kind: "activities" as const }],
    ["a hidden venue", { status: "hidden" as const, lat: 38.7215 }],
  ])("is refused beside %s", async (_, fields) => {
    const t = newConvexTest();
    const cityId = await seedLisbon(t);
    await catalogVenue(t, "miradouro sintetico", cityId, fields);
    const draft = draftIn(cityId);
    const { problems, twins, confirmation } = await t.query(
      editor.previewVenue,
      { draft },
    );
    expect(problems).toEqual(["duplicate"]);
    expect(twins).toMatchObject([{ sameName: true, sameSpot: true }]);
    expect(confirmation).toBeUndefined();
    const before = await venues(t);
    expect(
      await t.mutation(editor.createVenue, { draft, confirmation: "" }),
    ).toEqual(refusal("duplicate"));
    expect(await venues(t)).toEqual(before);
  });

  it("points a merged duplicate at the venue that survived", async () => {
    const t = newConvexTest();
    const cityId = await seedLisbon(t);
    const kept = await catalogVenue(t, "Kept", cityId, { kind: "activities" });
    await catalogVenue(t, "Miradouro Sintético", cityId, {
      status: "hidden",
      mergedInto: kept,
    });
    const { twins, problems } = await t.query(editor.previewVenue, {
      draft: draftIn(cityId),
    });
    expect(problems).toEqual(["duplicate"]);
    expect(twins).toMatchObject([{ placeId: kept, sameSpot: true }]);
  });

  it("gives the survivor's own distance after a merge", async () => {
    const t = newConvexTest();
    const cityId = await seedLisbon(t);
    const draft = draftIn(cityId);
    const kept = await catalogVenue(t, "Kept", cityId, {
      lat: draft.lat + 0.02,
      lng: draft.lng,
      kind: "activities",
    });
    await catalogVenue(t, draft.name, cityId, {
      lat: draft.lat,
      lng: draft.lng,
      kind: "activities",
      status: "hidden",
      mergedInto: kept,
    });
    const { twins } = await t.query(editor.previewVenue, { draft });
    expect(twins).toHaveLength(1);
    expect(twins[0].meters).toBeGreaterThan(2000);
    expect(twins[0].sameSpot).toBe(true);
  });

  it("lists a branch and a similar name nearby without refusing", async () => {
    const t = newConvexTest();
    const cityId = await seedLisbon(t);
    await catalogVenue(t, "Miradouro Sintético", cityId, { lat: 38.75 });
    await catalogVenue(t, "Quiosque Miradouro", cityId);
    await catalogVenue(t, "Miradouro Longe", cityId, { lat: 38.75 });
    const { twins, confirmation } = await t.query(editor.previewVenue, {
      draft: draftIn(cityId),
    });
    expect(twins.map(({ name }) => name)).toEqual([
      "Quiosque Miradouro",
      "Miradouro Sintético",
    ]);
    expect(confirmation).toBeDefined();
  });

  it.each<[string, Partial<Draft>]>([
    ["invalid_name", { name: " ! " }],
    ["invalid_point", { lat: 91 }],
    ["outside_city", { lat: 41.15, lng: -8.61 }],
    ["wrong_kind", { kind: "food" }],
    ["invalid_type", { type: "cemetery" }],
    ["invalid_source", { sourceUrl: "http://localhost/venue" }],
    ["invalid_source", { sourceUrl: "javascript:alert(1)" }],
    ["borrowed_source", { sourceUrl: "https://maps.app.goo.gl/x" }],
    ["borrowed_source", { sourceUrl: "https://www.google.pt/search?q=x" }],
    ["borrowed_source", { sourceUrl: "https://maps.apple.com/?q=x" }],
    ["borrowed_source", { sourceUrl: "https://www.openstreetmap.org/node/1" }],
    ["borrowed_source", { sourceUrl: "https://www.openstreetmap.de/karte/" }],
    ["borrowed_source", { sourceUrl: "https://share.google/abc" }],
    ["borrowed_source", { sourceUrl: "https://g.co/kgs/abc" }],
    ["borrowed_source", { sourceUrl: "https://g.page/cafe" }],
    ["borrowed_source", { sourceUrl: "https://m.google.com/maps" }],
    ["borrowed_source", { sourceUrl: "https://www.apple.com/maps/" }],
  ])("is refused for %s", async (problem, fields) => {
    const t = newConvexTest();
    const cityId = await seedLisbon(t);
    const { problems, confirmation } = await t.query(editor.previewVenue, {
      draft: draftIn(cityId, fields),
    });
    expect(problems).toContain(problem);
    expect(confirmation).toBeUndefined();
  });

  it("is refused in a city that was merged away", async () => {
    const t = newConvexTest();
    const cityId = await seedLisbon(t);
    await t.run((ctx) => ctx.db.patch(cityId, { mergedInto: cityId }));
    const { problems } = await t.query(editor.previewVenue, {
      draft: draftIn(cityId),
    });
    expect(problems).toEqual(["no_city"]);
    expect(await t.query(editor.cities, { name: "Lisbon" })).toEqual([]);
  });

  it("can be taken down, but no other venue can", async () => {
    const t = newConvexTest();
    const cityId = await seedLisbon(t);
    const mine = await add(t, draftIn(cityId));
    const other = await catalogVenue(t, "Imported", cityId);
    const withdraw = async (placeId: Id<"places">) =>
      await t.mutation(editor.withdraw, {
        placeId,
        revision: (await open(t, placeId)).revision,
      });
    expect(await withdraw(other)).toEqual(refusal("not_added_by_hand"));
    await approve(t, mine.placeId);
    expect(await withdraw(mine.placeId)).toEqual(refusal("still_selected"));
    await plan(t, mine.placeId, { approved: false });
    expect(await withdraw(mine.placeId)).toMatchObject({
      kind: "saved",
      venue: { visibility: "hidden" },
    });
    expect(await withdraw(mine.placeId)).toEqual(refusal("not_added_by_hand"));
  });
});

describe("facts", () => {
  it("corrects and locks an imported fact against the next import", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    await importAll(t, [named("one", "Wrong Name")]);
    const [{ _id }] = await venues(t);
    expect(
      await saveFacts(t, _id, {
        identity: { name: "  Right   Name ", aliases: ["Wrong Name"] },
      }),
    ).toMatchObject({
      kind: "saved",
      venue: { name: "Right Name", aliases: ["Wrong Name"] },
    });
    vi.setSystemTime(Date.UTC(2027, 1, 1));
    await importAll(t, [named("one", "Newer Wrong Name")], {
      release: "2027-01-20.0",
    });
    expect((await open(t, _id)).name).toBe("Right Name");
  });

  it("locks a value that is already right", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    await importAll(t, [named("one", "Right")]);
    const [{ _id }] = await venues(t);
    await saveFacts(t, _id, { identity: { name: "Right", aliases: [] } });
    expect((await facts(t, _id)).identity).toEqual(editorFact);
  });

  it("refuses a new kind that makes the venue a duplicate", async () => {
    const t = newConvexTest();
    const cityId = await seedLisbon(t);
    await catalogVenue(t, "Cafe", cityId, LISBON);
    const other = await catalogVenue(t, "Cafe", cityId, {
      ...LISBON,
      kind: "activities",
    });
    const type = { kind: "food" as const, type: null, cuisine: null };
    expect(await saveFacts(t, other, { type })).toEqual(refusal("duplicate"));
    await patch(t, other, { lat: LISBON.lat + 0.01 });
    expect(await saveFacts(t, other, { type, point: LISBON })).toEqual(
      refusal("duplicate"),
    );
  });

  it("moves a venue to a distant city only together with its point", async () => {
    const t = newConvexTest();
    const placeId = await catalogVenue(t, "Cafe", await seedLisbon(t), {
      region: "Lisboa",
    });
    const porto = await t.mutation(internal.cityIdentity.seedCity, {
      name: "Porto",
      countryCode: "PT",
      lat: 41.1496,
      lng: -8.611,
      timezone: "Europe/Lisbon",
      wikidataId: "Q900003",
    });
    const address = {
      cityId: porto.cityId,
      address: null,
      neighborhood: null,
      postalCode: null,
    };
    const point = { lat: 41.15, lng: -8.61 };
    expect(await saveFacts(t, placeId, { point })).toEqual(
      refusal("outside_city"),
    );
    expect(await saveFacts(t, placeId, { address })).toEqual(
      refusal("outside_city"),
    );
    expect(await saveFacts(t, placeId, { address, point })).toMatchObject({
      kind: "saved",
      venue: { ...point, cityId: porto.cityId, cityName: "Porto" },
    });
    expect((await venues(t))[0].region).toBeUndefined();
  });

  it("records an official website only after it was checked", async () => {
    const t = newConvexTest();
    const placeId = await catalogVenue(t, "Cafe", await seedLisbon(t));
    const website = (url: string, checkedOfficial = true) =>
      saveFacts(t, placeId, { website: { url, checkedOfficial } }, url);
    const site = "https://cafe-sintetico.example/";
    expect(await website(site, false)).toEqual(refusal("website_not_checked"));
    expect(await website("https://instagram.com/cafe")).toEqual(
      refusal("social_profile"),
    );
    expect(await website("http://127.0.0.1/")).toMatchObject({
      kind: "refused",
    });
    expect(await website(site)).toMatchObject({
      kind: "saved",
      venue: { website: site },
    });
    expect((await facts(t, placeId)).contact).toEqual({
      source: "editor",
      locked: true,
      sourceUrl: site,
    });
    const cleared = await saveFacts(t, placeId, { website: null });
    expect(cleared).toMatchObject({ kind: "saved" });
    expect((await open(t, placeId)).website).toBeUndefined();
  });

  it.each<[string, Facts]>([
    ["nothing_to_save", {}],
    ["invalid_price", { price: { priceLevel: 5, costPerPerson: null } }],
    [
      "invalid_cost",
      {
        price: {
          priceLevel: null,
          costPerPerson: { min: 9, max: 1, currency: "EUR" },
        },
      },
    ],
    ["invalid_visit", { visitMinutes: { min: 0, max: 5 } }],
    ["no_open_day", { hours: { weekly: [] } }],
    [
      "invalid_hours",
      { hours: { weekly: [{ day: 1, ranges: [{ opens: 9, closes: 9 }] }] } },
    ],
    [
      "overlapping_hours",
      {
        hours: {
          weekly: [
            { day: 7, ranges: [{ opens: 1200, closes: 1560 }] },
            { day: 1, ranges: [{ opens: 60, closes: 600 }] },
          ],
        },
      },
    ],
  ])("refuses %s and writes nothing", async (problem, sent) => {
    const t = newConvexTest();
    const placeId = await catalogVenue(t, "Cafe", await seedLisbon(t));
    const before = await open(t, placeId);
    expect(await saveFacts(t, placeId, sent)).toEqual(refusal(problem));
    expect(await open(t, placeId)).toEqual(before);
  });

  it("saves all sections or none", async () => {
    const t = newConvexTest();
    const placeId = await catalogVenue(t, "Cafe", await seedLisbon(t));
    const before = await open(t, placeId);
    await saveFacts(t, placeId, {
      identity: { name: "Renamed", aliases: [] },
      price: { priceLevel: 9, costPerPerson: null },
    });
    expect(await open(t, placeId)).toEqual(before);
  });

  it("refuses a rename or a move onto another venue", async () => {
    const t = newConvexTest();
    const cityId = await seedLisbon(t);
    await catalogVenue(t, "Taken", cityId);
    const free = await catalogVenue(t, "Free", cityId);
    const far = await catalogVenue(t, "Taken", cityId, { lat: 38.75 });
    expect(
      await saveFacts(t, free, { identity: { name: "taken", aliases: [] } }),
    ).toEqual(refusal("duplicate"));
    expect(await saveFacts(t, far, { point: LISBON })).toEqual(
      refusal("duplicate"),
    );
  });

  it("gives a venue its city and keeps the city's own spelling", async () => {
    const t = newConvexTest();
    const cityId = await seedLisbon(t);
    const address = {
      cityId,
      address: "Rua 1",
      neighborhood: null,
      postalCode: null,
    };
    const cases = [
      ["Lisboa", "Lisboa"],
      ["Elsewhere", "Lisbon"],
    ];
    for (const [city, expected] of cases) {
      const placeId = await insertPlace(t, `Cafe ${city}`, { city });
      await saveFacts(t, placeId, { address });
      expect(await open(t, placeId)).toMatchObject({
        city: expected,
        cityId,
        address: "Rua 1",
        timezone: LISBON_CITY.timezone,
      });
    }
  });

  it.each(["merged", "hidden"])("leaves a %s venue alone", async (state) => {
    const t = newConvexTest();
    const cityId = await seedLisbon(t);
    const target = await catalogVenue(t, "Target", cityId);
    const placeId = await catalogVenue(t, "Cafe", cityId, {
      status: "hidden",
      ...(state === "merged" ? { mergedInto: target } : {}),
    });
    const before = await venues(t);
    expect(await saveFacts(t, placeId, { operatingStatus: "open" })).toEqual(
      refusal(state),
    );
    expect(await venues(t)).toEqual(before);
  });
});

describe("two editors at once", () => {
  it("refuses the second save of an old page", async () => {
    const t = newConvexTest();
    const placeId = await catalogVenue(t, "Cafe", await seedLisbon(t));
    const { revision } = await open(t, placeId);
    const rename = (name: string) =>
      t.mutation(editor.saveFacts, {
        placeId,
        revision,
        sourceUrl: SOURCE,
        facts: { identity: { name, aliases: [] } },
      });
    const outcomes = await Promise.all([rename("First"), rename("Second")]);
    expect(outcomes.map(({ kind }) => kind).sort()).toEqual(["saved", "stale"]);
  });

  it("notices a lock, a planning change and a hide", async () => {
    const t = newConvexTest();
    const placeId = await catalogVenue(t, "Cafe", await seedLisbon(t));
    const changes = [
      () => saveFacts(t, placeId, { identity: { name: "Cafe", aliases: [] } }),
      () => plan(t, placeId, { words: WORDS }),
      () => patch(t, placeId, { status: "hidden" }),
    ];
    for (const change of changes) {
      const { revision } = await open(t, placeId);
      await change();
      expect(
        await t.mutation(editor.savePlanning, {
          placeId,
          revision,
          approved: true,
        }),
      ).toEqual({ kind: "stale" });
    }
  });
});

describe("approval", () => {
  it("needs a city, a kind and reviewed words", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const placeId = await insertPlace(t, "Bare", { status: "catalog" });
    expect(await plan(t, placeId, { approved: true })).toEqual(
      refusal("no_city", "no_kind", "no_purpose", "no_groups", "no_dayparts"),
    );
    expect(await plan(t, placeId, { words: WORDS })).toEqual(
      refusal("no_city"),
    );
  });

  it("accepts only words from the lists", async () => {
    const t = newConvexTest();
    const placeId = await catalogVenue(t, "Cafe", await seedLisbon(t));
    for (const vibes of [["vegan"], ["morning"], ["Romantic"]])
      expect(await plan(t, placeId, { words: { ...WORDS, vibes } })).toEqual(
        refusal("unknown_word"),
      );
  });

  it("changes neither visibility nor the venue's own row", async () => {
    const t = newConvexTest();
    const placeId = await catalogVenue(t, "Cafe", await seedLisbon(t));
    const before = await venues(t);
    await approve(t, placeId);
    await plan(t, placeId, { pick: true });
    expect(await venues(t)).toEqual(before);
  });

  it("is separate from the Shelvr Pick", async () => {
    const t = newConvexTest();
    const cityId = await seedLisbon(t);
    const placeId = await catalogVenue(t, "Cafe", cityId);
    expect(await plan(t, placeId, { pick: true })).toMatchObject({
      venue: { isPick: true, approved: false },
    });
    expect(await names(t, cityId)).toEqual([]);
    await approve(t, placeId);
    await plan(t, placeId, { pick: false });
    expect(await read(t, cityId)).toMatchObject([{ isPick: false }]);
  });

  it("can be taken back, also from a hidden venue", async () => {
    const t = newConvexTest();
    const cityId = await seedLisbon(t);
    const placeId = await catalogVenue(t, "Cafe", cityId);
    await approve(t, placeId);
    expect(await names(t, cityId)).toEqual(["Cafe"]);
    await patch(t, placeId, { status: "hidden" });
    expect(await plan(t, placeId, { approved: false })).toMatchObject({
      kind: "saved",
    });
    await patch(t, placeId, { status: "catalog" });
    expect(await names(t, cityId)).toEqual([]);
    expect((await open(t, placeId)).words).toEqual({
      ...WORDS,
      occasions: ["date_night", "sunset"],
    });
  });

  it("keeps an approved venue's words complete", async () => {
    const t = newConvexTest();
    const placeId = await catalogVenue(t, "Cafe", await seedLisbon(t));
    await approve(t, placeId);
    expect(await plan(t, placeId, { words: { ...WORDS, groups: [] } })).toEqual(
      refusal("no_groups"),
    );
  });

  it("keeps the words complete when a Pick is saved with them", async () => {
    const t = newConvexTest();
    const placeId = await catalogVenue(t, "Cafe", await seedLisbon(t));
    await approve(t, placeId);
    expect(
      await plan(t, placeId, { words: { ...WORDS, groups: [] }, pick: true }),
    ).toEqual(refusal("no_groups"));
  });

  it("sees an approved twin behind many closer ones", async () => {
    const t = newConvexTest();
    const cityId = await seedLisbon(t);
    const placeId = await catalogVenue(t, "Cafe", cityId, LISBON);
    const far = await catalogVenue(t, "Cafe", cityId, {
      ...LISBON,
      lat: LISBON.lat + 0.0003,
    });
    await approve(t, far);
    for (let i = 0; i < 25; i++) await catalogVenue(t, "Cafe", cityId, LISBON);
    expect(await plan(t, placeId, { words: WORDS, approved: true })).toEqual(
      refusal("approved_twin"),
    );
  });

  it("is refused when too many venues share the name to compare", async () => {
    const t = newConvexTest();
    const cityId = await seedLisbon(t);
    const placeId = await catalogVenue(t, "Cafe", cityId);
    const other = await catalogVenue(t, "Bistro", cityId);
    for (let i = 0; i < 100; i++)
      await catalogVenue(t, "Cafe", cityId, { lng: 20 + i / 10 });
    expect(await plan(t, placeId, { words: WORDS, approved: true })).toEqual(
      refusal("too_many_namesakes"),
    );
    expect(
      await saveFacts(t, other, { identity: { name: "Cafe", aliases: [] } }),
    ).toEqual(refusal("too_many_namesakes"));
  });

  it("waits until Apple's name and point are replaced", async () => {
    const t = newConvexTest();
    const cityId = await seedLisbon(t);
    await store(t, "apple-1", "Live Cafe");
    const [{ _id }] = await venues(t);
    await saveFacts(t, _id, {
      address: { cityId, address: null, neighborhood: null, postalCode: null },
      type: { kind: "coffee", type: "cafe", cuisine: "coffee" },
    });
    const approval = { words: WORDS, approved: true };
    expect(await plan(t, _id, approval)).toEqual(refusal("apple_facts"));
    expect(await saveFacts(t, _id, { point: LISBON })).toEqual(
      refusal("apple_point"),
    );
    await saveFacts(t, _id, {
      identity: { name: "Live Cafe", aliases: [] },
      point: { lat: 38.7201, lng: -9.1401 },
    });
    expect(await plan(t, _id, approval)).toMatchObject({
      kind: "saved",
      venue: { visibility: "discover", approved: true, appleFacts: false },
    });
  });

  it("is refused beside an approved venue at the same spot", async () => {
    const t = newConvexTest();
    const cityId = await seedLisbon(t);
    const one = await catalogVenue(t, "Cafe", cityId);
    const two = await catalogVenue(t, "CAFÉ", cityId);
    await approve(t, one);
    expect(await plan(t, two, { words: WORDS, approved: true })).toEqual(
      refusal("approved_twin"),
    );
  });

  it("protects an imported venue from an import rollback", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const { runId } = await importAll(t, [
      named("one", "Approved"),
      named("two", "Plain", { lat: 38.73 }),
    ]);
    const [approved] = await venues(t);
    await approve(t, approved._id);
    expect((await previewOf(t, hideRun(runId))).protected).toEqual([
      { placeId: approved._id, reason: "editorial" },
    ]);
    await plan(t, approved._id, { approved: false });
    expect(await run(t, hideRun(runId))).toMatchObject({ changed: 2 });
  });
});

describe("the planner's reader", () => {
  it.each<[string, (cityId: Id<"cities">) => Partial<Doc<"places">>]>([
    ["hidden", () => ({ status: "hidden" })],
    ["closed", () => ({ operatingStatus: "closed" })],
    ["closed for now", () => ({ operatingStatus: "temporarily_closed" })],
    ["without a city", () => ({ cityId: undefined })],
    ["far from its city", () => ({ lat: 41 })],
    ["without a kind", () => ({ kind: undefined })],
  ])("leaves out an approved venue that is %s", async (_, change) => {
    const t = newConvexTest();
    const cityId = await seedLisbon(t);
    const placeId = await catalogVenue(t, "Cafe", cityId);
    await approve(t, placeId);
    await patch(t, placeId, change(cityId));
    expect(await names(t, cityId)).toEqual([]);
    const { venues: rows } = await t.query(editor.listed, { cityId });
    expect(rows).toMatchObject([{ approved: true }]);
    expect(rows[0].problems).not.toEqual([]);
  });

  it("leaves out a merged venue and never follows it", async () => {
    const t = newConvexTest();
    const cityId = await seedLisbon(t);
    const placeId = await catalogVenue(t, "Cafe", cityId);
    const survivor = await catalogVenue(t, "Survivor", cityId);
    await approve(t, placeId);
    await patch(t, placeId, { status: "hidden", mergedInto: survivor });
    expect(await names(t, cityId)).toEqual([]);
  });

  it("leaves a venue out of both cities after it moves", async () => {
    const t = newConvexTest();
    const cityId = await seedLisbon(t);
    const { cityId: sintra } = await t.mutation(
      internal.cityIdentity.seedCity,
      {
        ...LISBON_CITY,
        name: "Sintra",
        lat: 38.8,
        lng: -9.38,
        wikidataId: "Q900002",
        names: [],
      },
    );
    const placeId = await catalogVenue(t, "Cafe", cityId);
    await approve(t, placeId);
    await saveFacts(t, placeId, {
      address: {
        cityId: sintra,
        address: null,
        neighborhood: null,
        postalCode: null,
      },
    });
    expect(await names(t, cityId)).toEqual([]);
    expect(await names(t, sintra)).toEqual([]);
    expect((await open(t, placeId)).problems).toEqual(["moved_city"]);
    await plan(t, placeId, { approved: true });
    expect(await names(t, sintra)).toEqual(["Cafe"]);
  });

  describe("a venue imported 731 days ago", () => {
    const rankedOn = async (
      t: TestBackend,
      cityId: Id<"cities">,
      startAtMs?: number,
    ) =>
      rankCatalogCandidates(await read(t, cityId), {
        mode: "date",
        cityId,
        startAtMs,
        limit: 10,
      }).map(({ place }) => place.name);

    async function curate(pick: boolean) {
      const t = newConvexTest();
      const cityId = await seedLisbon(t);
      const now = Date.now();
      const placeId = await catalogVenue(t, "Cafe", cityId, {
        addedAt: now - 731 * DAY,
      });
      const outcome = await plan(t, placeId, {
        words: {
          vibes: ["cozy"],
          occasions: [],
          groups: ["couple"],
          dayparts: ["evening"],
        },
        approved: true,
        pick,
      });
      expect(outcome.kind).toBe("saved");
      return { t, cityId, placeId, now };
    }

    it("ranks for two years after it becomes a Pick", async () => {
      const { t, cityId, placeId, now } = await curate(true);
      const stored = await t.run(async (ctx) => ({
        place: await ctx.db.get(placeId),
        selection: await ctx.db.query("placeSelections").unique(),
      }));
      expect(stored.place?.pickedAt).toBeUndefined();
      expect(stored.selection?.pickedAt).toBeGreaterThanOrEqual(now);
      expect(await read(t, cityId)).toMatchObject([
        { isPick: true, selectionPickedAt: stored.selection?.pickedAt },
      ]);
      expect(await rankedOn(t, cityId)).toEqual(["Cafe"]);
      expect(await rankedOn(t, cityId, now + DAY)).toEqual(["Cafe"]);
      expect(await rankedOn(t, cityId, now + 731 * DAY)).toEqual([]);
    });

    it("stays fresh when a ranked Pick is ranked again", async () => {
      const { t, cityId, now } = await curate(true);
      const request = {
        mode: "date" as const,
        cityId,
        startAtMs: now + DAY,
        limit: 10,
      };
      const ranked = rankCatalogCandidates(await read(t, cityId), request);
      expect(ranked).toHaveLength(1);
      expect(rankCatalogCandidates(ranked, request)).toEqual(ranked);
    });

    it("stays stale when only its words are edited", async () => {
      const { t, cityId, placeId, now } = await curate(false);
      const edit = await plan(t, placeId, { words: WORDS });
      expect(edit.kind).toBe("saved");
      const [candidate] = await read(t, cityId);
      expect(candidate.isPick).toBe(false);
      expect(candidate).not.toHaveProperty("selectionPickedAt");
      expect(await rankedOn(t, cityId)).toEqual(["Cafe"]);
      expect(await rankedOn(t, cityId, now + DAY)).toEqual([]);
    });
  });

  it("answers nothing for a merged city", async () => {
    const t = newConvexTest();
    const cityId = await seedLisbon(t);
    await approve(t, await catalogVenue(t, "Cafe", cityId));
    await t.run((ctx) => ctx.db.patch(cityId, { mergedInto: cityId }));
    expect(await names(t, cityId)).toEqual([]);
  });

  it("stops at 300 inside Convex's limits, Picks first", async () => {
    const t = newConvexTest({ transactionLimits: true });
    const cityId = await seedLisbon(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 300; i++) {
        const placeId = await ctx.db.insert("places", {
          name: `Venue ${i}`,
          searchName: `venue ${i}`,
          city: "Lisbon",
          cityId,
          ...LISBON,
          kind: "food",
          status: "catalog",
          addedAt: 0,
        });
        await ctx.db.insert("placeDetails", { placeId, updatedAt: 0 });
        await ctx.db.insert("placeSelections", {
          placeId,
          cityId,
          approved: true,
          ...(i === 7 ? { pickedAt: 1 } : {}),
          ...WORDS,
          updatedAt: 0,
        });
      }
    });
    const extra = await catalogVenue(t, "One More", cityId);
    expect(await plan(t, extra, { words: WORDS, approved: true })).toEqual(
      refusal("city_full"),
    );
    for (const [limit, count] of [
      [1000, 300],
      [Infinity, 300],
      [2.9, 2],
      [0, 0],
      [-1, 0],
      [NaN, 0],
    ])
      expect(await read(t, cityId, limit)).toHaveLength(count);
    expect(await names(t, cityId, 1)).toEqual(["Venue 7"]);
    expect(await t.query(editor.candidates, { cityId })).toHaveLength(300);
  });
});

describe("search", () => {
  it("finds every state of a venue, exact names first", async () => {
    const t = newConvexTest();
    const cityId = await seedLisbon(t);
    await catalogVenue(t, "Café Azul Norte", cityId);
    await catalogVenue(t, "Café Azul", cityId, { status: "hidden" });
    await insertPlace(t, "Cafe Azul Live");
    await catalogVenue(t, "Café Verde", cityId);
    const find = (text: string) => t.query(editor.search, { text, cityId });
    const found = await find("cafe azul");
    expect(found[0]).toMatchObject({ name: "Café Azul", visibility: "hidden" });
    expect(found.map(({ name }) => name).sort()).toEqual([
      "Cafe Azul Live",
      "Café Azul",
      "Café Azul Norte",
    ]);
    expect(await find(" ")).toEqual([]);
  });

  it("answers null for an id that is not a venue", async () => {
    const t = newConvexTest();
    expect(await t.query(editor.venue, { placeId: "nonsense" })).toBeNull();
  });
});
