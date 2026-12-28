// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  allLinks,
  cafe,
  confirmed,
  pin,
  savePlacesOf,
  SPOT,
} from "./savePlaceLinks.test.helpers";
import { controls, measure } from "./savePlaceBackfill.test.helpers";
import {
  insertConsentingUser,
  newConvexTest,
  setTestConsent,
  type TestBackend,
} from "./test.setup";

const { savePlaceReverify } = internal;
const SECRET = "Marta's birthday";

type Venue = {
  id: string;
  name: string;
  locality: string;
  lat: number;
  lng: number;
  category?: string;
  street?: string;
};

const venue = (name: string, id: string, fields: Partial<Venue> = {}) => ({
  id,
  name,
  locality: "Lisbon",
  ...SPOT,
  category: "Cafe",
  street: "Rua Augusta",
  ...fields,
});

const placeReply = ({ id, name, locality, lat, lng, street }: Venue) => ({
  id,
  name,
  coordinate: { latitude: lat, longitude: lng },
  country: "Portugal",
  structuredAddress: { locality, fullThoroughfare: street },
});

const found = (each: Venue) => ({
  ...placeReply(each),
  poiCategory: each.category,
});

type Replies = {
  token?: () => Response | Promise<Response>;
  place?: (id: string) => Response | Promise<Response>;
  search?: (query: string) => Response | Promise<Response>;
};

function apple(venues: Venue[], replies: Replies = {}) {
  const calls: URL[] = [];
  const fetchMock = vi.fn(async (input: string) => {
    const url = new URL(input);
    expect(url.origin).toBe("https://maps-api.apple.com");
    calls.push(url);
    if (url.pathname === "/v1/token")
      return (
        (await replies.token?.()) ??
        Response.json({ accessToken: "maps", expiresInSeconds: 1800 })
      );
    if (url.pathname === "/v1/search") {
      const q = url.searchParams.get("q") ?? "";
      return (
        (await replies.search?.(q)) ??
        Response.json({
          results: venues
            .filter(({ name }) => q.startsWith(`${name},`))
            .map(found),
        })
      );
    }
    const id = decodeURIComponent(url.pathname.replace("/v1/place/", ""));
    const known = venues.find((each) => each.id === id);
    return (
      (await replies.place?.(id)) ??
      (known
        ? Response.json(placeReply(known))
        : new Response("{}", { status: 404 }))
    );
  });
  vi.stubGlobal("fetch", fetchMock);
  return {
    calls,
    paths: () => calls.map(({ pathname }) => pathname),
    sent: () => calls.map((url) => decodeURIComponent(url.href)).join("\n"),
  };
}

let privateKey: string;

beforeEach(async () => {
  if (privateKey === undefined) {
    const pair = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    );
    const der = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
    privateKey = btoa(String.fromCharCode(...new Uint8Array(der)));
  }
  vi.useFakeTimers();
  vi.stubEnv("APPLE_MAPS_PRIVATE_KEY", privateKey);
  vi.stubEnv("APPLE_MAPS_KEY_ID", "KEY1");
  vi.stubEnv("APPLE_MAPS_TEAM_ID", "TEAM1");
  vi.stubEnv("SAVE_PLACE_REVERIFY_ENABLED", "true");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function setup() {
  const t = newConvexTest();
  const userId = await t.run((ctx) => insertConsentingUser(ctx));
  return { t, userId };
}

const approve = { approved: true as const };

const start = (t: TestBackend, maxCalls = 500) =>
  t.mutation(savePlaceReverify.start, { ...approve, maxCalls });

const resume = (t: TestBackend, args = {}) =>
  t.mutation(savePlaceReverify.resume, { ...approve, ...args });

const preview = (t: TestBackend, args = {}) =>
  t.action(savePlaceReverify.preview, args);

async function latest(t: TestBackend): Promise<Doc<"savePlaceReverifyRuns">> {
  const run = await t.run((ctx) =>
    ctx.db.query("savePlaceReverifyRuns").order("desc").first(),
  );
  if (run === null) throw new Error("No run was started");
  return run;
}

async function step(t: TestBackend) {
  const { _id: runId, step: at } = await latest(t);
  await t.action(savePlaceReverify.runStep, { runId, step: at });
  return await latest(t);
}

async function runToStop(t: TestBackend) {
  while ((await latest(t)).state === "running") await step(t);
  return await latest(t);
}

const itemOf = async (t: TestBackend, itemId: Id<"items">) => {
  const item = await t.run((ctx) => ctx.db.get(itemId));
  if (item === null) throw new Error("The save is gone");
  return item;
};

const evidenceOf = async (t: TestBackend, itemId: Id<"items">) =>
  (await itemOf(t, itemId)).confirmedPlaces?.map((each) => each.venue.appleId);

const ROSE = venue("Rose Cafe", "R1");

async function oneSave(fields: Parameters<typeof savePlacesOf>[3] = {}) {
  const { t, userId } = await setup();
  const itemId = await savePlacesOf(
    t,
    userId,
    [cafe("Rose Cafe", "R1")],
    fields,
  );
  return { t, userId, itemId };
}

describe("the estimate", () => {
  it("counts what could be asked, without a call and while switched off", async () => {
    vi.stubEnv("SAVE_PLACE_REVERIFY_ENABLED", "");
    const { calls } = apple([ROSE]);
    const { t, userId } = await setup();
    await savePlacesOf(t, userId, [
      cafe("Rose Cafe", "R1"),
      cafe("Tulip Cafe", "R2"),
    ]);
    await savePlacesOf(t, userId, [cafe("Rose Cafe", "R1")]);
    await savePlacesOf(t, userId, [pin("No category", "R3")]);
    await savePlacesOf(t, userId, [pin("No identifier")]);
    await savePlacesOf(t, userId, [
      cafe("Private flat", "R4", { category: "Hospital" }),
    ]);
    await savePlacesOf(t, userId, [cafe("Rose Cafe", "R1")], {
      placesEdited: true,
    });
    await savePlacesOf(t, userId, [cafe("Rose Cafe", "R1")], {
      status: "processing",
    });
    await savePlacesOf(
      t,
      userId,
      [cafe("Rose Cafe", "R1")],
      confirmed(cafe("Rose Cafe", "R1")),
    );
    const before = await t.run((ctx) => ctx.db.query("items").collect());
    const report = await preview(t);
    expect(report).toMatchObject({
      scanComplete: true,
      venues: 2,
      saves: {
        saves: 8,
        eligibleSaves: 2,
        mostCalls: 12,
        saves_corrected: 1,
        saves_not_ready: 1,
        places_eligible: 3,
        places_already_confirmed: 1,
        places_category_missing: 1,
      },
    });
    expect(await preview(t, { pageSize: 1 })).toEqual({
      ...report,
      pages: 8,
    });
    expect(calls).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("items").collect())).toEqual(
      before,
    );
    expect(
      await t.run((ctx) => ctx.db.query("savePlaceReverifyRuns").collect()),
    ).toEqual([]);
  });

  it("reads dense saves", async () => {
    const { t, userId } = await setup();
    const cities = Array.from(
      { length: 30 },
      (_, i) => `Town ${String.fromCharCode(65 + (i % 26), 97 + (i >> 3))}`,
    );
    for (let save = 0; save < 5; save++) {
      const pins = cities.map((city, i) =>
        cafe(`Museum ${String.fromCharCode(75 + save, 97 + (i % 26))}x`, "X", {
          city,
          appleId: `D${save}.${i}`,
        }),
      );
      await savePlacesOf(t, userId, pins, {
        cities,
        places: pins.map(({ name, city }) => `${name}, ${city}`),
        intents: pins.map(({ name, city }) => ({
          kind: "open_maps",
          label: "Map",
          value: `${name}, ${city}`,
        })),
      });
    }
    const { pages: _pages, ...whole } = await preview(t, { pageSize: 100 });
    const { pages: _each, ...single } = await preview(t, { pageSize: 1 });
    expect(whole).toEqual(single);
    expect(whole).toMatchObject({
      scanComplete: true,
      saves: { saves: 5, places_eligible: 150, mostCalls: 600 },
    });
  });
});

describe("the switch and approval", () => {
  it("starts nothing while it is off", async () => {
    vi.stubEnv("SAVE_PLACE_REVERIFY_ENABLED", "");
    const { calls } = apple([ROSE]);
    const { t } = await oneSave();
    await expect(start(t)).rejects.toThrow("SAVE_PLACE_REVERIFY_ENABLED");
    expect(calls).toEqual([]);
  });

  it("needs approval, a call limit in range and Apple's keys", async () => {
    const { t } = await oneSave();
    await expect(
      t.mutation(savePlaceReverify.start, {
        approved: false,
        maxCalls: 100,
      } as never),
    ).rejects.toThrow();
    for (const maxCalls of [0, 15, 20.5, 10_001])
      await expect(start(t, maxCalls)).rejects.toThrow("maxCalls");
    vi.stubEnv("APPLE_MAPS_KEY_ID", "");
    await expect(start(t)).rejects.toThrow("not configured");
  });

  it("stops without a call when it is switched off during a run", async () => {
    const { calls } = apple([ROSE]);
    const { t } = await oneSave();
    await start(t);
    vi.stubEnv("SAVE_PLACE_REVERIFY_ENABLED", "false");
    expect(await step(t)).toMatchObject({
      state: "paused",
      pause: "switched_off",
      calls: 0,
    });
    expect(calls).toEqual([]);
  });

  it("never runs beside a backfill or a second run", async () => {
    apple([ROSE]);
    const { t } = await oneSave();
    controls("true", "true");
    vi.setSystemTime(Date.now() + 100);
    await measure(t, 1000);
    await start(t);
    await expect(start(t)).rejects.toThrow("already open");
    await expect(
      t.mutation(internal.savePlaceBackfill.start, {}),
    ).rejects.toThrow("re-verification is open");
    await t.mutation(savePlaceReverify.cancel, {});
    await t.mutation(internal.savePlaceBackfill.start, {});
    await expect(start(t)).rejects.toThrow("backfill is open");
  });
});

describe("a place Apple confirms", () => {
  it("adds only the private evidence", async () => {
    const { calls, paths, sent } = apple([ROSE]);
    const { t, itemId } = await oneSave({
      title: SECRET,
      note: SECRET,
      url: "https://example.com/marta",
    });
    const before = await itemOf(t, itemId);
    await start(t);
    const run = await runToStop(t);
    expect(run).toMatchObject({
      state: "finished",
      counts: { confirmed: 1 },
      places: 1,
      calls: calls.length,
    });
    const { confirmedPlaces, ...after } = await itemOf(t, itemId);
    expect(after).toEqual(before);
    expect(confirmedPlaces).toEqual([
      {
        pin: { name: "Rose Cafe", city: "Lisbon", ...SPOT },
        venue: expect.objectContaining({ appleId: "R1", category: "Cafe" }),
      },
    ]);
    expect(paths()).toEqual(["/v1/token", "/v1/place/R1", "/v1/search"]);
    expect(sent()).not.toContain("arta");
    expect(await allLinks(t)).toEqual([]);
    for (const table of ["restrictedVenues", "savePlaceLinkJobs"] as const)
      expect(await t.run((ctx) => ctx.db.query(table).collect())).toEqual([]);
    expect((await preview(t)).saves).toMatchObject({
      places_eligible: 0,
      places_already_confirmed: 1,
    });
  });

  it("searches with Apple's own name and point, not the person's", async () => {
    const own = venue("ROSE CAFÉ", "R1", { lat: 38.7205 });
    const { calls } = apple([own]);
    const { t, itemId } = await oneSave();
    await start(t);
    await runToStop(t);
    const search = calls.find(({ pathname }) => pathname === "/v1/search");
    expect(search?.searchParams.get("q")).toBe("ROSE CAFÉ, Lisbon");
    expect(search?.searchParams.get("searchLocation")).toBe("38.7205,-9.14");
    expect(await evidenceOf(t, itemId)).toEqual(["R1"]);
  });

  it("keeps evidence the save already had", async () => {
    apple([ROSE]);
    const { t, userId } = await setup();
    const tulip = cafe("Tulip Cafe", "R2");
    const itemId = await savePlacesOf(
      t,
      userId,
      [tulip, cafe("Rose Cafe", "R1")],
      confirmed(tulip),
    );
    await start(t);
    await runToStop(t);
    expect(await evidenceOf(t, itemId)).toEqual(["R2", "R1"]);
  });
});

describe("a place Apple does not confirm", () => {
  const twin = venue("Rose Cafe", "R9", { lat: 38.721 });
  it.each<[string, string, Venue[], Replies, object]>([
    ["an unknown ID", "id_not_found", [], {}, {}],
    [
      "a replaced ID",
      "id_changed",
      [],
      { place: () => Response.json(placeReply({ ...ROSE, id: "R2" })) },
      {},
    ],
    ["another name", "name_differs", [venue("Rose Bar", "R1")], {}, {}],
    [
      "a branch in the name",
      "name_differs",
      [venue("Rose Cafe Alfama", "R1")],
      {},
      {},
    ],
    [
      "no city",
      "answer_incomplete",
      [],
      {
        place: () =>
          Response.json({ ...placeReply(ROSE), structuredAddress: {} }),
      },
      {},
    ],
    ["two places of one name", "not_unique", [ROSE, twin], {}, {}],
    [
      "a search that finds another place",
      "not_unique",
      [ROSE],
      { search: () => Response.json({ results: [found(twin)] }) },
      {},
    ],
    [
      "a search that finds nothing",
      "not_unique",
      [ROSE],
      { search: () => Response.json({ results: [] }) },
      {},
    ],
    [
      "answers in two cities",
      "answers_differ",
      [ROSE],
      {
        search: () =>
          Response.json({ results: [found({ ...ROSE, locality: "Porto" })] }),
      },
      {},
    ],
    [
      "another category",
      "category_differs",
      [venue("Rose Cafe", "R1", { category: "Store" })],
      {},
      {},
    ],
    [
      "another city",
      "city_differs",
      [venue("Rose Cafe", "R1", { locality: "Porto" })],
      {},
      {},
    ],
    [
      "a point too far away",
      "point_differs",
      [venue("Rose Cafe", "R1", { lat: 38.9 })],
      {},
      {},
    ],
    [
      "another street",
      "location_differs",
      [ROSE],
      {},
      { places: ["Rose Cafe, Rua do Carmo"] },
    ],
  ])("skips %s", async (_name, outcome, venues, replies, fields) => {
    apple(venues, replies);
    const { t, itemId } = await oneSave(fields);
    const before = await itemOf(t, itemId);
    await start(t);
    expect(await runToStop(t)).toMatchObject({
      state: "finished",
      counts: { [outcome]: 1 },
    });
    expect(await itemOf(t, itemId)).toEqual(before);
  });

  it.each<[string, Parameters<typeof savePlacesOf>[2], object]>([
    ["a private label", [cafe("Rose Cafe", "R1")], { places: [SECRET] }],
    [
      "a second wording",
      [cafe("Rose Cafe", "R1")],
      { places: ["Rose Cafe terrace 2"] },
    ],
    [
      "one ID with two categories",
      [cafe("Rose Cafe", "R1"), cafe("Rose Cafe", "R1", { category: "Bar" })],
      {},
    ],
    [
      "a sensitive category",
      [cafe("Rose Cafe", "R1", { category: "Hospital" })],
      {},
    ],
    ["no category", [pin("Rose Cafe", "R1")], {}],
    [
      "places the person corrected",
      [cafe("Rose Cafe", "R1")],
      { placesEdited: true },
    ],
  ])("asks nothing about %s", async (name, pins, fields) => {
    const { calls, sent } = apple([ROSE]);
    const { t, userId } = await setup();
    const itemId = await savePlacesOf(t, userId, pins, fields);
    await start(t);
    expect((await runToStop(t)).state).toBe("finished");
    if (name === "a private label") {
      expect(sent()).not.toContain("arta");
      return;
    }
    expect(calls).toEqual([]);
    expect(await evidenceOf(t, itemId)).toBeUndefined();
  });
});

describe("a save that changes during the lookup", () => {
  type Change = (
    t: TestBackend,
    ids: { itemId: Id<"items">; userId: Id<"users"> },
  ) => Promise<unknown>;
  const patch =
    (fields: Partial<Doc<"items">>): Change =>
    (t, { itemId }) =>
      t.run((ctx) => ctx.db.patch(itemId, fields));
  const changes: [string, Change][] = [
    ["a new label", patch({ places: ["Tulip Cafe"] })],
    ["a new pin", patch({ placePins: [cafe("Rose Cafe", "R7")] })],
    ["a correction", patch({ placesEdited: true })],
    ["another run of the save", patch({ processingRunId: "second" })],
    ["a retry in progress", patch({ status: "processing" })],
    [
      "a deleted save",
      (t, { itemId }) => t.run((ctx) => ctx.db.delete(itemId)),
    ],
    [
      "a withdrawn permission",
      (t, { userId }) =>
        t.run((ctx) => setTestConsent(ctx, userId, "declined")),
    ],
    [
      "an account being deleted",
      (t, { userId }) =>
        t.run((ctx) => ctx.db.patch(userId, { deleting: true })),
    ],
    ["a pause", (t) => t.mutation(savePlaceReverify.pause, {})],
    [
      "a switch turned off",
      async () => vi.stubEnv("SAVE_PLACE_REVERIFY_ENABLED", "false"),
    ],
  ];

  it.each(changes)("stops asking after %s", async (_name, change) => {
    const { t, userId, itemId } = await oneSave();
    const { paths } = apple([ROSE], {
      place: async () => {
        await change(t, { itemId, userId });
        return Response.json(placeReply(ROSE));
      },
    });
    await start(t);
    await step(t);
    expect(paths()).toEqual(["/v1/token", "/v1/place/R1"]);
    expect((await latest(t)).counts).toEqual({ changed: 1 });
    const item = await t.run((ctx) => ctx.db.get(itemId));
    expect(item?.confirmedPlaces).toBeUndefined();
  });

  it.each(changes)("asks nothing after the token and %s", async (_, change) => {
    const { t, userId, itemId } = await oneSave();
    const { paths } = apple([ROSE], {
      token: async () => {
        await change(t, { itemId, userId });
        return Response.json({ accessToken: "maps" });
      },
    });
    await start(t);
    await step(t);
    expect(paths()).toEqual(["/v1/token"]);
    expect((await latest(t)).counts).toEqual({ changed: 1 });
  });

  it.each(changes)("searches no further after %s", async (_name, change) => {
    const { t, userId, itemId } = await oneSave();
    const { paths } = apple([ROSE], {
      search: async () => {
        await change(t, { itemId, userId });
        return Response.json({ results: [] });
      },
    });
    await start(t);
    await step(t);
    expect(paths()).toEqual(["/v1/token", "/v1/place/R1", "/v1/search"]);
    expect((await latest(t)).counts).toEqual({ changed: 1 });
  });

  it.each(changes)("stores nothing after %s", async (_name, change) => {
    const { t, userId, itemId } = await oneSave();
    apple([ROSE], {
      search: async () => {
        await change(t, { itemId, userId });
        return Response.json({ results: [found(ROSE)] });
      },
    });
    await start(t);
    await step(t);
    expect((await latest(t)).counts).toEqual({ changed: 1 });
    const item = await t.run((ctx) => ctx.db.get(itemId));
    expect(item?.confirmedPlaces).toBeUndefined();
  });
});

const names = (count: number) =>
  Array.from({ length: count }, (_, i) => String.fromCharCode(65 + i)).map(
    (letter) => `Cafe ${letter}lba`,
  );

async function threeSaves() {
  const { t, userId } = await setup();
  const venues = names(12).map((name, i) => venue(name, `V${i}`));
  for (const from of [0, 4, 8])
    await savePlacesOf(
      t,
      userId,
      venues.slice(from, from + 4).map(({ name, id }) => cafe(name, id)),
    );
  return { t, userId, venues };
}

const allEvidence = async (t: TestBackend) =>
  (await t.run((ctx) => ctx.db.query("items").collect())).flatMap(
    ({ confirmedPlaces = [] }) => confirmedPlaces.map((e) => e.venue.appleId),
  );

describe("the run", () => {
  it("stops after five places, then finishes without asking twice", async () => {
    const { t, venues } = await threeSaves();
    const { calls, paths } = apple(venues);
    await start(t);
    expect(await runToStop(t)).toMatchObject({
      state: "paused",
      pause: "canary",
      places: 5,
      calls: calls.length,
      counts: { confirmed: 5 },
    });
    expect(await allEvidence(t)).toHaveLength(5);
    await resume(t);
    expect(await runToStop(t)).toMatchObject({
      state: "finished",
      places: 12,
      calls: calls.length,
      counts: { confirmed: 12 },
    });
    expect(new Set(await allEvidence(t)).size).toBe(12);
    const asked = paths().filter((path) => path.startsWith("/v1/place/"));
    expect(new Set(asked).size).toBe(asked.length);
  });

  it("never makes more calls than it may", async () => {
    const { t, venues } = await threeSaves();
    const { calls } = apple(venues);
    await start(t, 20);
    await runToStop(t);
    await resume(t);
    expect(await runToStop(t)).toMatchObject({
      state: "paused",
      pause: "call_limit",
      maxCalls: 20,
    });
    expect(calls.length).toBeLessThanOrEqual(20);
    await resume(t, { maxCalls: 100 });
    expect(await runToStop(t)).toMatchObject({ state: "finished" });
  });

  it("does a step once", async () => {
    const { t } = await oneSave();
    const { calls } = apple([ROSE]);
    await start(t);
    const { _id: runId, step: at } = await latest(t);
    await Promise.all([
      t.action(savePlaceReverify.runStep, { runId, step: at }),
      t.action(savePlaceReverify.runStep, { runId, step: at }),
    ]);
    expect(calls).toHaveLength(3);
    expect(await allEvidence(t)).toEqual(["R1"]);
  });

  it("keeps the reserved calls of a step that died, and asks again", async () => {
    const { t, itemId } = await oneSave();
    apple([ROSE]);
    await start(t);
    const { _id: runId, step: at } = await latest(t);
    await t.mutation(savePlaceReverify.claim, { runId, step: at });
    expect(await latest(t)).toMatchObject({ state: "running", calls: 4 });
    await t.mutation(savePlaceReverify.pause, {});
    await resume(t);
    expect(await runToStop(t)).toMatchObject({ state: "finished", calls: 7 });
    expect(await evidenceOf(t, itemId)).toEqual(["R1"]);
  });

  it.each<[string, Replies]>([
    ["the token", { token: () => new Response("", { status: 503 }) }],
    ["the ID lookup", { place: () => new Response("", { status: 429 }) }],
    ["the search", { search: () => new Response("", { status: 500 }) }],
  ])("tries three times when %s fails, then pauses", async (_name, replies) => {
    const { t, itemId } = await oneSave();
    const { calls } = apple([ROSE], replies);
    await start(t);
    expect(await runToStop(t)).toMatchObject({
      state: "paused",
      pause: "unavailable",
      attempts: 3,
      places: 0,
      counts: {},
      calls: calls.length,
    });
    apple([ROSE]);
    await resume(t);
    expect(await runToStop(t)).toMatchObject({
      state: "finished",
      attempts: 0,
    });
    expect(await evidenceOf(t, itemId)).toEqual(["R1"]);
  });

  it.each<[string, Replies, number]>([
    ["the token", { token: () => new Response("", { status: 401 }) }, 1],
    ["the ID lookup", { place: () => new Response("", { status: 403 }) }, 2],
    ["the search", { search: () => new Response("", { status: 403 }) }, 3],
  ])("pauses at once when Apple refuses %s", async (_name, replies, asked) => {
    const { t } = await oneSave();
    const { calls } = apple([ROSE], replies);
    await start(t);
    expect(await runToStop(t)).toMatchObject({
      state: "paused",
      pause: "refused",
      calls: asked,
    });
    expect(calls).toHaveLength(asked);
  });

  it("goes on past deleted saves and leaves out newer ones", async () => {
    const { t, userId, venues } = await threeSaves();
    apple([...venues, ROSE]);
    await start(t);
    await runToStop(t);
    vi.setSystemTime(Date.now() + 60_000);
    const newer = await savePlacesOf(t, userId, [cafe("Rose Cafe", "R1")]);
    await t.run(async (ctx) => {
      const [, second] = await ctx.db.query("items").collect();
      await ctx.db.delete(second._id);
    });
    await resume(t);
    expect(await runToStop(t)).toMatchObject({ state: "finished" });
    expect(await allEvidence(t)).toHaveLength(8);
    expect(await evidenceOf(t, newer)).toBeUndefined();
  });

  it("cancels, and shows and logs only counts", async () => {
    const logs: string[] = [];
    for (const level of ["log", "warn", "error"] as const)
      vi.spyOn(console, level).mockImplementation((line) => logs.push(line));
    const { t, itemId } = await oneSave({ title: SECRET });
    apple([ROSE], { place: () => new Response("", { status: 503 }) });
    await preview(t);
    await start(t);
    await runToStop(t);
    await t.mutation(savePlaceReverify.cancel, {});
    const status = await t.query(savePlaceReverify.status, {});
    expect(status).toMatchObject({ state: "cancelled" });
    const text = JSON.stringify([status, logs]);
    for (const value of ["arta", "Rose", '"R1"', "Lisbon", "38.72", itemId])
      expect(text).not.toContain(value);
    expect(logs.length).toBeGreaterThan(2);
  });
});

it.each(["token", "search"])(
  "checks withdrawal during %s before sending another request",
  async (phase) => {
    const { t, userId } = await oneSave();
    const withdraw = () =>
      t.run((ctx) => setTestConsent(ctx, userId, "declined"));
    const { paths } = apple([ROSE], {
      token: async () => {
        if (phase === "token") await withdraw();
        return Response.json({ accessToken: "maps", expiresInSeconds: 1800 });
      },
      search: async () => {
        await withdraw();
        return Response.json({ results: [] });
      },
    });
    await start(t);
    await step(t);
    expect(paths()).toEqual(
      phase === "token"
        ? ["/v1/token"]
        : ["/v1/token", "/v1/place/R1", "/v1/search"],
    );
    expect((await latest(t)).counts).toEqual({ changed: 1 });
  },
);

it.each([
  { poiCategory: "Hospital" },
  {
    structuredAddress: {
      locality: ROSE.locality,
      fullThoroughfare: "Other Street",
    },
  },
])("rejects contradictory identity facts %j", async (fields) => {
  const { t, itemId } = await oneSave();
  apple([ROSE], {
    place: () => Response.json({ ...placeReply(ROSE), ...fields }),
  });
  await start(t);
  expect((await runToStop(t)).counts).toEqual({ answers_differ: 1 });
  expect(await evidenceOf(t, itemId)).toBeUndefined();
});

it("resumes a split save after negative matches within the estimate", async () => {
  const { t, venues } = await threeSaves();
  const { paths } = apple(venues, {
    search: () => Response.json({ results: [] }),
  });
  const estimate = await preview(t);
  await start(t, estimate.saves.mostCalls);
  expect((await runToStop(t)).places).toBe(5);
  await resume(t);
  expect(await runToStop(t)).toMatchObject({ state: "finished", places: 12 });
  expect(paths().filter((path) => path.startsWith("/v1/place/"))).toHaveLength(
    12,
  );
});

it("keeps street and house numbers separate across replies", async () => {
  const { t } = await oneSave();
  apple([{ ...ROSE, street: "12 3rd St" }], {
    place: () => Response.json(placeReply({ ...ROSE, street: "1 23rd St" })),
  });
  await start(t);
  expect((await runToStop(t)).counts).toEqual({ answers_differ: 1 });
});

describe("location clues on older saves", () => {
  it("accepts repeated names in a multi-place save across the pilot pause", async () => {
    const { t, userId } = await setup();
    const venues = names(14).map((name, i) =>
      venue(i < 5 ? name + "'s" : name, "V" + i),
    );
    const placeLocations = venues.map(({ name }) => ({
      name,
      location: name.replaceAll("'", "’"),
    }));
    const itemId = await savePlacesOf(
      t,
      userId,
      venues.map(({ name, id }) => cafe(name, id)),
      { placeLocations },
    );
    const before = await itemOf(t, itemId);
    apple(venues);
    await start(t);
    expect((await runToStop(t)).pause).toBe("canary");
    await resume(t);
    expect((await runToStop(t)).counts).toEqual({ confirmed: 14 });
    expect(await evidenceOf(t, itemId)).toEqual(venues.map((v) => v.id));
    expect(await itemOf(t, itemId)).toEqual({
      ...before,
      confirmedPlaces: expect.any(Array),
    });
  });

  it.each([
    "Rose Cafe, Elm Street",
    "Rose Cafe Porto",
    "Rose Cafe, 17 High Street",
    "Rose Cafe (Annex)",
    "RoseCafe",
    "@RoseCafe",
    "Porto",
  ])("retains the location check for %s", async (location) => {
    const { t, itemId } = await oneSave({
      placeLocations: [
        { name: ROSE.name, location: ROSE.name },
        { name: ROSE.name, location },
      ],
    });
    apple([ROSE]);
    await start(t);
    expect((await runToStop(t)).counts).toEqual({ location_differs: 1 });
    expect(await evidenceOf(t, itemId)).toBeUndefined();
  });
});

it("retries only repeated name clues before the previous call limit", async () => {
  const { t, userId } = await setup();
  const venues = names(16).map((name, i) => venue(name, "V" + i));
  for (const group of [
    venues.slice(0, 5),
    venues.slice(5, 9),
    venues.slice(9),
  ]) {
    await savePlacesOf(
      t,
      userId,
      group.map((v) => cafe(v.name, v.id)),
      {
        placeLocations: group
          .filter((v) => v.id !== "V1")
          .map(({ name }) => ({ name, location: name })),
      },
    );
  }
  apple([venues[0]]);
  await start(t, 24);
  await runToStop(t);
  await resume(t);
  const first = await runToStop(t);
  expect(first.pause).toBe("call_limit");
  expect(first.places).toBe(9);
  const retry = (retryRepeatedNamesFrom: number) =>
    t.mutation(savePlaceReverify.start, {
      ...approve,
      maxCalls: 36,
      retryRepeatedNamesFrom,
    });
  await expect(retry(first.startedAt + 1)).rejects.toThrow(
    "paused between saves",
  );
  expect((await latest(t)).state).toBe("paused");
  const { paths } = apple(venues);
  await retry(first.startedAt);
  expect((await runToStop(t)).pause).toBe("canary");
  await resume(t);
  expect(await runToStop(t)).toMatchObject({
    state: "finished",
    repeatedOnly: true,
    counts: { confirmed: 7 },
  });
  expect(paths().filter((p) => p.startsWith("/v1/place/"))).toEqual(
    venues.slice(2, 9).map((v) => "/v1/place/" + v.id),
  );
  expect((await t.run((ctx) => ctx.db.get(first._id)))?.state).toBe(
    "cancelled",
  );
});
