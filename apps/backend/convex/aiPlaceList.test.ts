// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "@convex/_generated/api";
import type { FunctionArgs } from "convex/server";
import type { Id } from "@convex/_generated/dataModel";
import {
  expectSavePlacesMatch,
  newConvexTest,
  insertConsentingUser,
} from "./test.setup";
import { PLACE_LIST_CITIES_SYSTEM } from "./model/placeList";
import { stubAppleMapsEnv } from "./appleMaps.test.helpers";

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

const LIST_ID = "PiSwyqmbpwpP_Nr5sAang4x5QxbKwA";
const SHORT = "https://maps.app.goo.gl/MMjvFNWpUTjiupHc9";
const LANDED = `https://www.google.com/maps/@35.68,136.48,8z/data=!4m2!11m1!2s${LIST_ID}`;
const ENDPOINT = `https://www.google.com/maps/preview/entitylist/getlist?authuser=0&hl=en&gl=us&pb=!1m4!1s${LIST_ID}!2e1!3m1!1e1!2e2!3e2!4i500!16b1`;

const PLACES: [string, string, string, string][] = [
  ["Marcy Land", "Uni ramen", "Minato City, Tokyo", "Tokyo"],
  ["Savoy Azabujuban", "Bluefin tuna pizza", "Azabujuban, Tokyo", "Tokyo"],
  ["Mori Mori Tei", "Best Hamburg ever", "115 Oiwake, Karuizawa", "Karuizawa"],
  ["Noyanopan", "", "Toranomon, Tokyo", "Tokyo"],
];

function listBody(
  places = PLACES,
  latitudes: (number | undefined)[] = PLACES.map((_, i) => (3560 + i) / 100),
) {
  const entries = places.map(([name, note, address], i) => [
    null,
    [
      null,
      null,
      name,
      null,
      address,
      latitudes[i] === undefined ? null : [null, null, latitudes[i], 139.7],
    ],
    name,
    note,
  ]);
  return (
    ")]}'\n" +
    JSON.stringify([
      [[LIST_ID], 4, [], ["Sam Lee"], "Tokyo", "", null, null, entries],
    ])
  );
}

function respond(url: string, contentType: string, body: string) {
  return {
    ok: true,
    finalUrl: url,
    status: 200,
    contentType,
    bytes: new TextEncoder().encode(body),
  };
}

function serveList(body = listBody()) {
  safeFetch.mockImplementation(async (url: string) => {
    if (url === SHORT) return respond(LANDED, "text/html", "<html></html>");
    if (url === ENDPOINT) return respond(url, "application/json", body);
    return { ok: false, code: "http_error", status: 599 };
  });
}

const CLUES_READ_OFF_LIST_LINES = [
  { name: "Marcy Land", location: "Minato City, Tokyo" },
  { name: "Savoy Azabujuban", location: "Azabujuban, Tokyo" },
];

function model(cityCall: () => Promise<unknown>, extra: object = {}) {
  generateObject.mockImplementation(async (call: { system?: string }) =>
    call.system === PLACE_LIST_CITIES_SYSTEM
      ? await cityCall()
      : {
          object: {
            title: "Tokyo food",
            description: "Places to eat in Tokyo.",
            tags: ["restaurants"],
            intents: [
              { kind: "open_maps", label: "Map", value: "Mori Mori Tei" },
              { kind: "open_maps", label: "Map", value: "Marcy Land" },
            ],
            cities: ["Tokyo"],
            places: ["Marcy Land"],
            placeLocations: CLUES_READ_OFF_LIST_LINES,
            ...extra,
          },
        },
  );
}

const NAMED = async () => ({
  object: {
    cities: PLACES.map(([, , , city], i) => ({ index: i + 1, city })),
  },
});

async function saveList(t: ReturnType<typeof newConvexTest>) {
  const userId = await t.run(async (ctx) => {
    const userId = await insertConsentingUser(ctx);
    await ctx.db.insert("subscriptions", {
      userId,
      status: "pro",
      expiresAt: Date.now() + 24 * 60 * 60 * 1000,
      updatedAt: Date.now(),
    });
    return userId;
  });
  const itemId = await t.run((ctx) =>
    ctx.db.insert("items", {
      userId,
      type: "link",
      url: SHORT,
      status: "processing",
      processingRunId: "run-1",
      processingStartedAt: Date.now(),
      tags: [],
      searchText: "",
    }),
  );
  return { userId, itemId };
}

async function savesOf(t: ReturnType<typeof newConvexTest>, userId: string) {
  return await t.run((ctx) =>
    ctx.db
      .query("items")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect(),
  );
}

async function located(
  t: ReturnType<typeof newConvexTest>,
  job = "locateItem",
) {
  const jobs = await t.run((ctx) =>
    ctx.db.system.query("_scheduled_functions").collect(),
  );
  return jobs
    .filter((scheduled) => scheduled.name.includes(job))
    .map((job) => (job.args[0] as { itemId: Id<"items"> }).itemId);
}

beforeEach(() => {
  vi.stubEnv("POSTHOG_PROJECT_TOKEN", "");
  safeFetch.mockReset();
  generateObject.mockReset();
  serveList();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("processItem on a shared Google Maps list", () => {
  it("makes one save per city with the list's own places", async () => {
    model(NAMED);
    const t = newConvexTest();
    const { userId, itemId } = await saveList(t);
    await t.action(internal.ai.processItem, { itemId, runId: "run-1" });

    const saves = await savesOf(t, userId);
    expect(
      saves.map(({ title, cities, places, status, content }) => ({
        title,
        cities,
        places,
        status,
        content,
      })),
    ).toEqual([
      {
        title: "Tokyo",
        cities: ["Tokyo"],
        places: ["Marcy Land", "Savoy Azabujuban", "Noyanopan"],
        status: "ready",
        content:
          "Marcy Land — Uni ramen\nSavoy Azabujuban — Bluefin tuna pizza\nNoyanopan",
      },
      {
        title: "Karuizawa · Tokyo",
        cities: ["Karuizawa"],
        places: ["Mori Mori Tei"],
        status: "ready",
        content: "Mori Mori Tei — Best Hamburg ever",
      },
    ]);
    expect(saves[1]).toMatchObject({
      url: SHORT,
      siteName: "Google Maps",
      author: "Sam Lee",
      description: "Places to eat in Tokyo.",
    });
    expect(saves[1].searchText).toContain("mori mori tei");
    expect(saves[0].intents?.map((intent) => intent.value)).toEqual([
      "Marcy Land",
    ]);
    expect(new Set(await located(t))).toEqual(
      new Set(saves.map((save) => save._id)),
    );
    expect(new Set(await located(t, "identifyPins"))).toEqual(
      new Set(saves.map((save) => save._id)),
    );
    expect(saves.map((save) => save.placePins)).toEqual([
      [
        { name: "Marcy Land", lat: 35.6, lng: 139.7, city: "Tokyo" },
        { name: "Savoy Azabujuban", lat: 35.61, lng: 139.7, city: "Tokyo" },
        { name: "Noyanopan", lat: 35.63, lng: 139.7, city: "Tokyo" },
      ],
      [{ name: "Mori Mori Tei", lat: 35.62, lng: 139.7, city: "Karuizawa" }],
    ]);
    await expectSavePlacesMatch(t, userId);
  });

  it("does not limit a city's own save to the countries read off the whole list", async () => {
    model(NAMED, { placeCountries: ["US"] });
    const t = newConvexTest();
    const { userId, itemId } = await saveList(t);
    await t.action(internal.ai.processItem, { itemId, runId: "run-1" });
    expect(
      (await savesOf(t, userId)).flatMap((save) => save.placeCountries ?? []),
    ).toEqual([]);
  });

  it("puts each listed place's cuisine on the save of its own city", async () => {
    model(NAMED, {
      placeCuisines: [
        { name: "Marcy Land", cuisine: "noodles" },
        { name: "Mori Mori Tei", cuisine: "burger" },
        { name: "Savoy Azabujuban", cuisine: "pizza" },
      ],
    });
    const t = newConvexTest();
    const { userId, itemId } = await saveList(t);
    await t.action(internal.ai.processItem, { itemId, runId: "run-1" });

    expect(
      (await savesOf(t, userId)).map(({ title, placeCuisines }) => ({
        title,
        placeCuisines,
      })),
    ).toEqual([
      {
        title: "Tokyo",
        placeCuisines: [
          { name: "Marcy Land", cuisine: "noodles" },
          { name: "Savoy Azabujuban", cuisine: "pizza" },
        ],
      },
      {
        title: "Karuizawa · Tokyo",
        placeCuisines: [{ name: "Mori Mori Tei", cuisine: "burger" }],
      },
    ]);
  });

  it("leaves a list place pinned at the list's point when Apple's lookup runs", async () => {
    model(NAMED);
    const t = newConvexTest();
    const { userId, itemId } = await saveList(t);
    await t.action(internal.ai.processItem, { itemId, runId: "run-1" });
    const before = (await savesOf(t, userId)).map((save) => save.placePins);
    for (const id of await located(t)) {
      await t.action(internal.placePins.locateItem, { itemId: id });
    }
    expect((await savesOf(t, userId)).map((save) => save.placePins)).toEqual(
      before,
    );
  });

  it("adds no second copy of a part when the list is read again", async () => {
    model(NAMED);
    const t = newConvexTest();
    const { userId, itemId } = await saveList(t);
    await t.action(internal.ai.processItem, { itemId, runId: "run-1" });
    await t.run((ctx) =>
      ctx.db.patch(itemId, { status: "processing", processingRunId: "run-2" }),
    );
    await t.action(internal.ai.processItem, { itemId, runId: "run-2" });

    const titles = (await savesOf(t, userId)).map((save) => save.title);
    expect(titles).toEqual(["Tokyo", "Karuizawa · Tokyo"]);
  });

  it("keeps the model's reading when it cannot name the cities", async () => {
    model(async () => {
      throw new Error("model down");
    });
    const t = newConvexTest();
    const { userId, itemId } = await saveList(t);
    await t.action(internal.ai.processItem, { itemId, runId: "run-1" });

    const saves = await savesOf(t, userId);
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({
      status: "ready",
      title: "Tokyo food",
      places: ["Marcy Land"],
      enrichment: "partial",
      stepFailed: true,
    });
  });

  it("splits the list on a Retry after the city call failed", async () => {
    model(async () => {
      throw new Error("model down");
    });
    const t = newConvexTest();
    const { userId, itemId } = await saveList(t);
    await t.action(internal.ai.processItem, { itemId, runId: "run-1" });

    model(NAMED);
    await t.run((ctx) =>
      ctx.db.patch(itemId, { status: "processing", processingRunId: "run-2" }),
    );
    await t.action(internal.ai.processItem, { itemId, runId: "run-2" });

    const saves = await savesOf(t, userId);
    expect(saves).toHaveLength(2);
    for (const save of saves) {
      expect(save.status).toBe("ready");
      expect(save.enrichment).toBeUndefined();
      expect(save.stepFailed).toBeUndefined();
    }
  });
});

describe("the points a shared list gives", () => {
  type Listed = [name: string, latitude?: number, city?: string];

  function serve(listed: Listed[]) {
    const places = listed.map(
      ([name, , city = "Tokyo"]): (typeof PLACES)[number] => [
        name,
        "",
        city,
        city,
      ],
    );
    serveList(
      listBody(
        places,
        listed.map(([, latitude]) => latitude),
      ),
    );
    model(async () => ({
      object: {
        cities: places.map(([, , , city], i) => ({ index: i + 1, city })),
      },
    }));
  }

  async function readList(
    t: ReturnType<typeof newConvexTest>,
    save: Awaited<ReturnType<typeof saveList>>,
    runId = "run-1",
  ) {
    await t.run((ctx) =>
      ctx.db.patch(save.itemId, {
        status: "processing",
        processingRunId: runId,
      }),
    );
    await t.action(internal.ai.processItem, { itemId: save.itemId, runId });
    const jobs = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    for (const job of jobs.filter(({ name }) => name.includes("locateItem")))
      await t.action(
        internal.placePins.locateItem,
        job.args[0] as FunctionArgs<typeof internal.placePins.locateItem>,
      );
    return (await savesOf(t, save.userId)).map((item) =>
      item.placePins?.map(({ name, lat }) => [name, lat]),
    );
  }

  async function imported(listed: Listed[]) {
    serve(listed);
    const t = newConvexTest();
    return await readList(t, await saveList(t));
  }

  const first = { name: "Cafe Uno", lat: 35.6, lng: 139.7, city: "Tokyo" };
  const second = { ...first, lat: 35.603 };
  const identified = { ...second, appleId: "B", category: "Cafe" };

  async function branches(
    latitudes: number[],
    {
      retry,
      answer = () => ({ id: "B", latitude: 35.6026 }),
    }: {
      retry?: boolean;
      answer?: (latitude: number) => { id: string; latitude: number };
    } = {},
  ) {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const t = newConvexTest();
    const { userId, itemId } = await saveList(t);
    const owner = t.withIdentity({ subject: `${userId}|session` });
    if (retry)
      await t.run((ctx) => ctx.db.patch(itemId, { placePins: [identified] }));
    await stubAppleMapsEnv();
    vi.stubGlobal("fetch", async (input: string) => {
      const url = new URL(input);
      if (url.pathname === "/v1/token")
        return Response.json({ accessToken: "maps", expiresInSeconds: 1800 });
      const { id, latitude } = answer(
        Number(url.searchParams.get("searchLocation")?.split(",")[0]),
      );
      return Response.json({
        results: [
          {
            id,
            name: second.name,
            poiCategory: identified.category,
            structuredAddress: { locality: second.city },
            coordinate: { latitude, longitude: second.lng },
          },
        ],
      });
    });
    serve(latitudes.map((lat) => [first.name, lat]));
    await t.action(internal.ai.processItem, { itemId, runId: "run-1" });
    const jobs = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    const run = (job: "identifyPins" | "locateItem") =>
      t.action(
        internal.placePins[job],
        jobs.find(({ name }) => name.includes(job))!.args[0] as {
          itemId: Id<"items">;
        },
      );
    return {
      run,
      map: () => owner.query(api.mapPlaces.listMapPlaces, {}),
      item: () => t.run((ctx) => ctx.db.get(itemId)),
      checkSync: () => expectSavePlacesMatch(t, userId),
    };
  }

  it.each(["before", "after"])(
    "identifies the nearest branch once when identification runs %s location",
    async (order) => {
      const { run, map, item, checkSync } = await branches([
        first.lat,
        second.lat,
      ]);
      if (order === "before") await run("identifyPins");
      await run("locateItem");
      if (order === "after") await run("identifyPins");
      expect((await item())?.placePins).toEqual([first, identified]);
      expect((await item())?.confirmedPlaces).toMatchObject([
        { pin: second, venue: { appleId: "B", lat: 35.6026 } },
      ]);
      expect(await map()).toMatchObject([first, identified]);
      await checkSync();
    },
  );

  it.each([
    { reverse: false, a: 35.6021, b: 35.603 },
    { reverse: true, a: 35.6021, b: 35.603 },
    { reverse: false, a: 35.6024, b: 35.6038 },
    { reverse: true, a: 35.6024, b: 35.6038 },
    { reverse: false, a: 35.6024, b: 35.60365 },
    { reverse: true, a: 35.6024, b: 35.60365 },
  ])(
    "keeps both IDs when replies at $a and $b are closest to one branch (reversed: $reverse)",
    async ({ reverse, a, b }) => {
      const near = { ...first, lat: 35.601 };
      const listed = reverse ? [second, near] : [near, second];
      const answer = (lat: number) =>
        lat === second.lat
          ? { id: "B", latitude: b }
          : { id: "A", latitude: a };
      const { run, map, item, checkSync } = await branches(
        listed.map((pin) => pin.lat),
        { answer },
      );
      await run("identifyPins");
      await run("locateItem");
      const stored = await item();
      const expected = listed.map((pin) => ({
        ...pin,
        appleId: answer(pin.lat).id,
        category: "Cafe",
      }));
      expect(stored?.placePins).toEqual(expected);
      expect(stored?.confirmedPlaces).toMatchObject(
        listed.map((pin) => ({
          pin,
          venue: { appleId: answer(pin.lat).id, lat: answer(pin.lat).latitude },
        })),
      );
      expect(await map()).toMatchObject(expected);
      await checkSync();
    },
  );

  it("uses the nearest eligible points when the two replies cross", async () => {
    const near = { ...first, lat: 35.601 };
    const { run, item } = await branches([near.lat, second.lat], {
      answer: (lat) =>
        lat === near.lat
          ? { id: "B", latitude: second.lat }
          : { id: "A", latitude: near.lat },
    });
    await run("identifyPins");
    expect((await item())?.placePins).toEqual([
      { ...near, appleId: "A", category: "Cafe" },
      identified,
    ]);
  });

  it("keeps all three matches when resolving one conflict creates another", async () => {
    const listed = [35.601, 35.603, 35.605];
    const { run, item } = await branches(listed, {
      answer: (lat) => ({ id: String(lat), latitude: lat + 0.0014 }),
    });
    await run("identifyPins");
    expect((await item())?.placePins).toEqual(
      listed.map((lat) => ({
        ...first,
        lat,
        appleId: String(lat),
        category: "Cafe",
      })),
    );
  });

  it("uses the nearest eligible point when only the other branch's lookup found it", async () => {
    const near = { ...first, lat: 35.601 };
    const { run, item } = await branches([near.lat, second.lat], {
      answer: (lat) =>
        lat === near.lat
          ? { id: "B", latitude: second.lat }
          : { id: "Far", latitude: 35.68 },
    });
    await run("identifyPins");
    expect((await item())?.placePins).toEqual([near, identified]);
  });

  it("keeps the inherited ID at its own point on the map through a retry", async () => {
    const closer = { ...first, lat: 35.601 };
    const { run, map, item, checkSync } = await branches(
      [closer.lat, second.lat],
      { retry: true },
    );
    await run("locateItem");
    expect((await item())?.placePins).toEqual([closer, identified]);
    expect(await map()).toMatchObject([identified]);
    await run("identifyPins");
    expect((await item())?.placePins).toEqual([closer, identified]);
    expect((await item())?.confirmedPlaces ?? []).toEqual([]);
    expect(await map()).toMatchObject([identified]);
    await checkSync();
  });

  it.each<[string, Listed[]]>([
    [
      "two branches with one name",
      [
        ["Cafe Uno", 35.6],
        ["Savoy", 35.61],
        ["Cafe Uno", 35.64],
      ],
    ],
    [
      "two branches spelled in different case",
      [
        ["Cafe Uno", 35.6],
        ["Savoy", 35.61],
        ["CAFE UNO", 35.64],
      ],
    ],
    [
      "one place far from the others",
      [
        ["Marcy Land", 35.6],
        ["Savoy", 35.61],
        ["Noyanopan", 35.62],
        ["Mori Mori Tei", 36.6],
      ],
    ],
    [
      "far places beside a name with a far branch",
      [
        ["Cafe Uno", 35.6],
        ["Cafe Uno", 38.05],
        ["Marcy Land", 35.61],
        ["Savoy", 35.62],
        ["Noyanopan", 36.5],
        ["Mori Mori Tei", 36.51],
      ],
    ],
  ])("keeps %s", async (_, listed) => {
    expect(await imported(listed)).toEqual([listed]);
  });

  it("keeps two branches on the save of a second city", async () => {
    expect(
      await imported([
        ["Marcy Land", 35.6],
        ["Savoy", 35.61],
        ["Noyanopan", 35.62],
        ["Cafe Uno", 36.34, "Karuizawa"],
        ["Cafe Uno", 36.36, "Karuizawa"],
      ]),
    ).toEqual([
      [
        ["Marcy Land", 35.6],
        ["Savoy", 35.61],
        ["Noyanopan", 35.62],
      ],
      [
        ["Cafe Uno", 36.34],
        ["Cafe Uno", 36.36],
      ],
    ]);
  });

  it.each(["Cafe Uno", "CAFE UNO"])(
    "pins a place once when the list repeats it at one point as %s",
    async (repeat) => {
      expect(
        await imported([
          ["Cafe Uno", 35.6],
          ["Savoy", 35.61],
          [repeat, 35.6],
        ]),
      ).toEqual([
        [
          ["Cafe Uno", 35.6],
          ["Savoy", 35.61],
        ],
      ]);
    },
  );

  it("drops the pin of a place the list no longer has on a second read", async () => {
    const t = newConvexTest();
    const save = await saveList(t);
    serve([
      ["Cafe Uno", 35.6],
      ["Savoy", 35.61],
      ["Cafe Uno", 35.64],
    ]);
    await readList(t, save);
    const shorter: Listed[] = [
      ["Cafe Uno", 35.6],
      ["Cafe Uno", 35.64],
    ];
    serve(shorter);
    expect(await readList(t, save, "run-2")).toEqual([shorter]);
  });

  it("replaces a pin stored earlier under the place's name and city", async () => {
    const t = newConvexTest();
    const save = await saveList(t);
    const listed: Listed[] = [
      ["Cafe Uno", 35.6],
      ["Savoy", 35.61],
    ];
    serve(listed);
    await t.run((ctx) =>
      ctx.db.patch(save.itemId, {
        placePins: [{ name: "Cafe Uno, Tokyo", lat: 35.7, lng: 139.7 }],
      }),
    );
    expect(await readList(t, save)).toEqual([listed]);
  });

  it("still lets the lookup correct pins the list did not give", async () => {
    model(async () => {
      throw new Error("model down");
    });
    const t = newConvexTest();
    const save = await saveList(t);
    await t.run((ctx) =>
      ctx.db.patch(save.itemId, {
        placePins: [{ name: "Old Place", lat: 35.6, lng: 139.7 }],
      }),
    );
    expect(await readList(t, save)).toEqual([[]]);
  });

  it("keeps the pin found earlier for a listed place without a point", async () => {
    const t = newConvexTest();
    const save = await saveList(t);
    serve([["Cafe Uno", 35.6], ["Savoy"]]);
    await t.run((ctx) =>
      ctx.db.patch(save.itemId, {
        placePins: [{ name: "Savoy", lat: 35.61, lng: 139.7, city: "Tokyo" }],
      }),
    );
    expect(await readList(t, save)).toEqual([
      [
        ["Cafe Uno", 35.6],
        ["Savoy", 35.61],
      ],
    ]);
  });
});

describe("addPlaceListParts", () => {
  const PART = {
    title: "Tokyo · Kyoto",
    cities: ["Kyoto"],
    places: ["Ippodo"],
    pins: [],
    content: "Ippodo",
  };

  it("adds nothing for a run that no longer owns the save", async () => {
    const t = newConvexTest();
    const { userId, itemId } = await saveList(t);
    await t.run((ctx) => ctx.db.patch(itemId, { status: "ready" }));
    const added = await t.mutation(internal.items.addPlaceListParts, {
      itemId,
      runId: "run-old",
      parts: [PART],
    });
    expect(added).toBe(0);
    expect(await savesOf(t, userId)).toHaveLength(1);
  });

  it("adds nothing for an account being deleted", async () => {
    const t = newConvexTest();
    const { userId, itemId } = await saveList(t);
    await t.run(async (ctx) => {
      await ctx.db.patch(itemId, { status: "ready" });
      await ctx.db.patch(userId, { deleting: true });
    });
    const added = await t.mutation(internal.items.addPlaceListParts, {
      itemId,
      runId: "run-1",
      parts: [PART],
    });
    expect(added).toBe(0);
  });

  it("adds no other parts once the owner's Pro has lapsed", async () => {
    const t = newConvexTest();
    const { userId, itemId } = await saveList(t);
    await t.run(async (ctx) => {
      await ctx.db.patch(itemId, { status: "ready" });
      const sub = await ctx.db
        .query("subscriptions")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .unique();
      await ctx.db.patch(sub!._id, { expiresAt: Date.now() - 1000 });
    });
    const added = await t.mutation(internal.items.addPlaceListParts, {
      itemId,
      runId: "run-1",
      parts: [PART],
    });
    expect(added).toBe(0);
    expect(await savesOf(t, userId)).toHaveLength(1);
  });
});
