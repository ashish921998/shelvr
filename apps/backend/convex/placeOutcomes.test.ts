// @vitest-environment edge-runtime
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { distanceKm, type LatLng } from "./model/trip";
import { newConvexTest, setTestConsent, signedInUser } from "./test.setup";
import fixture from "./testdata/placeEval/videos.json";

type Answer =
  | { kind: "in" }
  | { kind: "far"; at: [number, number] }
  | { kind: "namesake"; at: [number, number]; nearby?: boolean }
  | { kind: "unknown" };

const CENTRES: Record<string, LatLng> = {
  Lisbon: { lat: 38.7223, lng: -9.1393 },
  "Mexico City": { lat: 19.4326, lng: -99.1332 },
  Tokyo: { lat: 35.6762, lng: 139.6503 },
  "New York": { lat: 40.7128, lng: -74.006 },
  Paris: { lat: 48.8566, lng: 2.3522 },
};

const SCRIPT: Record<string, Answer> = {
  "Grutas Tolantongo": { kind: "far", at: [20.65, -99.0] },
  Teotihuacan: { kind: "far", at: [19.692, -98.844] },
  Xochimilco: { kind: "far", at: [19.257, -99.103] },
  Micho: { kind: "namesake", at: [43.7858, -85.5028] },
  Fabric: { kind: "namesake", at: [51.5203, -0.1025], nearby: true },
  "Marandina da Arco Benderra": { kind: "unknown" },
  "Jenny's quesadillas": { kind: "unknown" },
};

function spread(name: string): number {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) % 1000;
  return (hash / 1000 - 0.5) * 0.06;
}

function apple(city: string, script: Record<string, Answer> = SCRIPT) {
  const centre = CENTRES[city];
  return vi.fn(async (input: string) => {
    const url = new URL(input);
    if (url.pathname === "/v1/token")
      return Response.json({ accessToken: "maps", expiresInSeconds: 1800 });
    const name = (url.searchParams.get("q") ?? "").split(",")[0].trim();
    const answer = script[name] ?? { kind: "in" };
    const near = url.searchParams.has("searchLocation");
    const point: [number, number] | null =
      answer.kind === "unknown"
        ? null
        : answer.kind === "in" ||
            (answer.kind === "namesake" && near && answer.nearby)
          ? [centre.lat + spread(name), centre.lng + spread(`${name}.`)]
          : answer.at;
    return Response.json({
      results: point
        ? [
            {
              name,
              id: `ID-${name}`,
              poiCategory: "Restaurant",
              coordinate: { latitude: point[0], longitude: point[1] },
            },
          ]
        : [],
    });
  });
}

async function withMaps(city: string, script?: Record<string, Answer>) {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const der = new Uint8Array(
    await crypto.subtle.exportKey("pkcs8", pair.privateKey),
  );
  vi.stubEnv("APPLE_MAPS_PRIVATE_KEY", btoa(String.fromCharCode(...der)));
  vi.stubEnv("APPLE_MAPS_KEY_ID", "KEY1");
  vi.stubEnv("APPLE_MAPS_TEAM_ID", "TEAM1");
  vi.stubGlobal("fetch", apple(city, script));
}

async function save(city: string, places: string[]) {
  const t = newConvexTest();
  const { userId, t: owner } = await signedInUser(t, { pro: true });
  const itemId = await t.run((ctx) =>
    ctx.db.insert("items", {
      userId,
      type: "link",
      url: "https://www.tiktok.com/@someone/video/1",
      status: "ready",
      tags: [],
      searchText: "",
      cities: [city],
      places,
      processingRunId: "run-1",
    }),
  );
  return { t, owner, userId, itemId };
}

type Saved = Awaited<ReturnType<typeof save>>;

async function outcome({ t, owner, itemId }: Saved) {
  const item = await t.run((ctx) => ctx.db.get(itemId));
  const response = await owner.query(api.placeCorrections.getPlaces, {
    itemId,
  });
  const unplaced = response?.unplaced;
  const onMap = new Set(
    (await owner.query(api.mapPlaces.listMapPlaces, {}))
      .filter((pin) => pin.itemId === itemId)
      .map((pin) => pin.name.toLowerCase()),
  );
  const editor = response?.places;
  return {
    item,
    unplaced: (unplaced ?? []).map((entry) => entry.name),
    reasons: Object.fromEntries(
      (unplaced ?? []).map((entry) => [entry.name, entry.reason]),
    ),
    onMap,
    editor: editor ?? [],
  };
}

function accounted(
  places: string[],
  result: Awaited<ReturnType<typeof outcome>>,
) {
  const listed = new Set(result.unplaced.map((name) => name.toLowerCase()));
  return places.map((name) => {
    const key = name.toLowerCase();
    const pinned = result.onMap.has(key);
    return { name, pinned, listed: listed.has(key) };
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("every accepted place ends pinned or listed as not on the map", () => {
  type Video = { id: string; city: string; places: string[][] };
  const videos = (fixture as { videos: Video[] }).videos;
  const report: Record<string, unknown>[] = [];

  afterAll(() => {
    if (process.env.PLACE_OUTCOMES_REPORT)
      process.stdout.write(`PLACE_OUTCOMES ${JSON.stringify(report)}\n`);
  });

  it.each(videos.map((video) => [video.id, video] as const))(
    "%s",
    async (_id, video) => {
      await withMaps(video.city);
      const places = video.places.map((spellings) => spellings[0]);
      const saved = await save(video.city, places);
      await saved.t.action(internal.placePins.locateItem, {
        itemId: saved.itemId,
      });
      const result = await outcome(saved);
      const rows = accounted(places, result);
      for (const row of rows)
        expect([row.name, row.pinned !== row.listed]).toEqual([row.name, true]);
      const centre = CENTRES[video.city];
      for (const pin of result.item?.placePins ?? [])
        expect(distanceKm(pin, centre)).toBeLessThanOrEqual(80);
      expect(result.editor.map((place) => place.name).sort()).toEqual(
        [...places].sort(),
      );
      report.push({
        id: video.id,
        places: places.length,
        pinned: rows.filter((row) => row.pinned).length,
        listed: rows
          .filter((row) => row.listed)
          .map((row) => [
            row.name,
            SCRIPT[row.name]?.kind ?? "in",
            result.reasons[row.name],
          ]),
      });
    },
  );
});

describe("not on the map, by save and place state", () => {
  it("lists nothing while the lookup has not run, then the place Apple cannot find", async () => {
    await withMaps("Lisbon");
    const saved = await save("Lisbon", ["Rocco", "Marandina da Arco Benderra"]);
    expect((await outcome(saved)).unplaced).toEqual([]);
    await saved.t.action(internal.placePins.locateItem, {
      itemId: saved.itemId,
    });
    expect((await outcome(saved)).unplaced).toEqual([
      "Marandina da Arco Benderra",
    ]);
  });

  it("lists a name once when the save names it twice", async () => {
    await withMaps("Lisbon");
    const saved = await save("Lisbon", [
      "Marandina da Arco Benderra",
      "marandina da arco benderra",
    ]);
    await saved.t.action(internal.placePins.locateItem, {
      itemId: saved.itemId,
    });
    expect((await outcome(saved)).unplaced).toEqual([
      "Marandina da Arco Benderra",
    ]);
  });

  it("drops a place the person removed in Edit places", async () => {
    await withMaps("Lisbon");
    const saved = await save("Lisbon", ["Rocco", "Marandina da Arco Benderra"]);
    await saved.t.action(internal.placePins.locateItem, {
      itemId: saved.itemId,
    });
    const current = await saved.owner.query(api.placeCorrections.getPlaces, {
      itemId: saved.itemId,
    });
    await saved.owner.mutation(api.placeCorrections.savePlaces, {
      itemId: saved.itemId,
      version: current!.version,
      places: current!.places.filter((place) => place.name === "Rocco"),
    });
    expect((await outcome(saved)).unplaced).toEqual([]);
  });

  it("lists every place at once for an owner who declined AI, since no lookup will run", async () => {
    await withMaps("Lisbon");
    const saved = await save("Lisbon", ["Rocco"]);
    await saved.t.run((ctx) => setTestConsent(ctx, saved.userId, "declined"));
    expect((await outcome(saved)).unplaced).toEqual(["Rocco"]);
  });

  it("waits through Apple's retries and lists the place only after the last one", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    await withMaps("Lisbon");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) =>
        new URL(input).pathname === "/v1/token"
          ? Response.json({ accessToken: "maps", expiresInSeconds: 1800 })
          : new Response("", { status: 503 }),
      ),
    );
    const saved = await save("Lisbon", ["Rocco"]);
    vi.useFakeTimers();
    await saved.t.action(internal.placePins.locateItem, {
      itemId: saved.itemId,
    });
    expect((await outcome(saved)).unplaced).toEqual([]);
    await saved.t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    expect((await outcome(saved)).reasons).toEqual({ Rocco: "noAnswer" });
  });

  it("says Apple gave no answer when Apple Maps is not set up", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const saved = await save("Lisbon", ["Rocco"]);
    await saved.t.action(internal.placePins.locateItem, {
      itemId: saved.itemId,
    });
    expect((await outcome(saved)).reasons).toEqual({ Rocco: "noAnswer" });
  });

  it("records only the places a lookup searched, so one added meanwhile waits for its own", async () => {
    await withMaps("Lisbon");
    const saved = await save("Lisbon", ["Marandina da Arco Benderra"]);
    const todo = await saved.t.query(internal.placePins.toLocate, {
      itemId: saved.itemId,
    });
    const current = await saved.owner.query(api.placeCorrections.getPlaces, {
      itemId: saved.itemId,
    });
    vi.useFakeTimers();
    await saved.owner.mutation(api.placeCorrections.savePlaces, {
      itemId: saved.itemId,
      version: current!.version,
      places: [...current!.places, { name: "Picapau", city: "Lisbon" }],
    });
    await saved.t.mutation(internal.placePins.storePins, {
      itemId: saved.itemId,
      version: todo!.version,
      found: [],
      lookup: { searched: todo!.names, farAway: [], unanswered: [] },
    });
    expect((await outcome(saved)).reasons).toEqual({
      "Marandina da Arco Benderra": "notFound",
    });
  });

  it("does not list a place added in Edit places while its own lookup is still waiting", async () => {
    await withMaps("Lisbon");
    const saved = await save("Lisbon", ["Rocco"]);
    await saved.t.action(internal.placePins.locateItem, {
      itemId: saved.itemId,
    });
    const current = await saved.owner.query(api.placeCorrections.getPlaces, {
      itemId: saved.itemId,
    });
    vi.useFakeTimers();
    await saved.owner.mutation(api.placeCorrections.savePlaces, {
      itemId: saved.itemId,
      version: current!.version,
      places: [...current!.places, { name: "Picapau", city: "Lisbon" }],
    });
    expect((await outcome(saved)).unplaced).toEqual([]);
    await saved.t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    expect((await outcome(saved)).unplaced).toEqual([]);
  });

  it("says whether Apple found nothing or found the place too far from the save's city", async () => {
    await withMaps("Paris");
    const saved = await save("Paris", [
      "PNY",
      "Blend",
      "Bomaye",
      "Micho",
      "Marandina da Arco Benderra",
    ]);
    await saved.t.action(internal.placePins.locateItem, {
      itemId: saved.itemId,
    });
    expect((await outcome(saved)).reasons).toEqual({
      Micho: "farAway",
      "Marandina da Arco Benderra": "notFound",
    });
    await saved.t.action(internal.placePins.locateItem, {
      itemId: saved.itemId,
      keepPins: true,
    });
    expect((await outcome(saved)).reasons).toEqual({
      Micho: "farAway",
      "Marandina da Arco Benderra": "notFound",
    });
    await saved.t.run((ctx) =>
      ctx.db.patch(saved.itemId as Id<"items">, { processingRunId: "run-2" }),
    );
    await saved.t.action(internal.placePins.locateItem, {
      itemId: saved.itemId,
      refresh: true,
    });
    expect((await outcome(saved)).reasons).toEqual({
      Micho: "farAway",
      "Marandina da Arco Benderra": "notFound",
    });
  });

  it("settles the current run when a retry scheduled by an earlier run lands last", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await withMaps("Lisbon");
    const saved = await save("Lisbon", ["Marandina da Arco Benderra"]);
    await saved.t.run((ctx) =>
      ctx.db.patch(saved.itemId as Id<"items">, { processingRunId: "run-2" }),
    );
    await saved.t.action(internal.placePins.locateItem, {
      itemId: saved.itemId,
      attempt: 2,
    });
    expect((await outcome(saved)).unplaced).toEqual([
      "Marandina da Arco Benderra",
    ]);
  });

  it("ignores a lookup that finished for a run the save has since replaced", async () => {
    await withMaps("Lisbon");
    const saved = await save("Lisbon", ["Marandina da Arco Benderra"]);
    const old = await saved.t.query(internal.placePins.toLocate, {
      itemId: saved.itemId,
    });
    await saved.t.run((ctx) =>
      ctx.db.patch(saved.itemId as Id<"items">, { processingRunId: "run-2" }),
    );
    await saved.t.mutation(internal.placePins.storePins, {
      itemId: saved.itemId,
      version: old!.version,
      found: [],
      lookup: { searched: old!.names, farAway: [], unanswered: [] },
    });
    expect((await outcome(saved)).unplaced).toEqual([]);
  });

  it("says a distant match is too far when the save already has nearby pins", async () => {
    await withMaps("Paris");
    const saved = await save("Paris", ["PNY", "Blend", "Bomaye"]);
    await saved.t.action(internal.placePins.locateItem, {
      itemId: saved.itemId,
    });
    const current = await saved.owner.query(api.placeCorrections.getPlaces, {
      itemId: saved.itemId,
    });
    vi.useFakeTimers();
    await saved.owner.mutation(api.placeCorrections.savePlaces, {
      itemId: saved.itemId,
      version: current!.version,
      places: [...current!.places, { name: "Micho", city: "Paris" }],
    });
    await saved.t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    expect((await outcome(saved)).reasons).toEqual({ Micho: "farAway" });
  });

  it.each([
    [
      "too far when the branch is distant",
      [43.7858, -85.5028],
      { Micho: "farAway" },
    ],
    ["nothing when the branch is nearby", [48.86, 2.35], {}],
  ])(
    "says a longer branch name beside nearby pins is %s",
    async (_case, [latitude, longitude], reasons) => {
      await withMaps("Paris");
      const saved = await save("Paris", ["PNY", "Blend", "Micho"]);
      await saved.t.run((ctx) =>
        ctx.db.patch(saved.itemId as Id<"items">, {
          placeLocations: [{ name: "Micho", location: "Rue de Lappe" }],
          placePins: [
            { name: "PNY", ...CENTRES.Paris, city: "Paris" },
            { name: "Blend", ...CENTRES.Paris, city: "Paris" },
          ],
        }),
      );
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string) =>
          new URL(input).pathname === "/v1/token"
            ? Response.json({ accessToken: "maps", expiresInSeconds: 1800 })
            : Response.json({
                results: [
                  {
                    name: "Micho Lappe",
                    id: "lappe",
                    poiCategory: "Restaurant",
                    coordinate: { latitude, longitude },
                  },
                ],
              }),
        ),
      );
      await saved.t.action(internal.placePins.locateItem, {
        itemId: saved.itemId,
      });
      const result = await outcome(saved);
      expect(result.reasons).toEqual(reasons);
      expect(result.onMap.has("micho")).toBe(!("Micho" in reasons));
    },
  );

  it("forgets a removed place's reason, so adding it back waits for its own lookup", async () => {
    await withMaps("Paris");
    const saved = await save("Paris", ["PNY", "Blend", "Bomaye", "Micho"]);
    await saved.t.action(internal.placePins.locateItem, {
      itemId: saved.itemId,
    });
    expect((await outcome(saved)).reasons).toEqual({ Micho: "farAway" });
    vi.useFakeTimers();
    const edit = async (places: { name: string; city?: string }[]) => {
      const current = await saved.owner.query(api.placeCorrections.getPlaces, {
        itemId: saved.itemId,
      });
      const kept = current!.places.filter(({ name }) => name !== "Micho");
      await saved.owner.mutation(api.placeCorrections.savePlaces, {
        itemId: saved.itemId,
        version: current!.version,
        places: [...kept, ...places],
      });
    };
    await edit([]);
    await edit([{ name: "Micho", city: "Paris" }]);
    expect((await outcome(saved)).reasons).toEqual({});
    await saved.t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    expect((await outcome(saved)).reasons).toEqual({ Micho: "farAway" });
  });

  it("says too far when only the first, wider search finds the place", async () => {
    await withMaps("Paris");
    const nearby = apple("Paris");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input);
        return url.searchParams.has("searchLocation") &&
          url.searchParams.get("q")?.startsWith("Micho")
          ? Response.json({ results: [] })
          : nearby(input);
      }),
    );
    const saved = await save("Paris", ["PNY", "Blend", "Bomaye", "Micho"]);
    await saved.t.action(internal.placePins.locateItem, {
      itemId: saved.itemId,
    });
    expect((await outcome(saved)).reasons).toEqual({ Micho: "farAway" });
    await saved.t.action(internal.placePins.locateItem, {
      itemId: saved.itemId,
    });
    expect((await outcome(saved)).reasons).toEqual({ Micho: "notFound" });
  });

  it("drops an earlier reason while a retry is pending, then gives the retry's own", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    await withMaps("Paris");
    const saved = await save("Paris", ["PNY", "Blend", "Bomaye", "Micho"]);
    await saved.t.action(internal.placePins.locateItem, {
      itemId: saved.itemId,
    });
    expect((await outcome(saved)).reasons).toEqual({ Micho: "farAway" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) =>
        new URL(input).pathname === "/v1/token"
          ? Response.json({ accessToken: "maps", expiresInSeconds: 1800 })
          : new Response("", { status: 503 }),
      ),
    );
    vi.useFakeTimers();
    await saved.t.action(internal.placePins.locateItem, {
      itemId: saved.itemId,
    });
    expect((await outcome(saved)).reasons).toEqual({});
    await saved.t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    expect((await outcome(saved)).reasons).toEqual({ Micho: "noAnswer" });
  });

  it("keeps a reason that a pending retry for an older location or run did not look up", async () => {
    await withMaps("Lisbon");
    const saved = await save("Lisbon", ["Marandina da Arco Benderra"]);
    await saved.t.action(internal.placePins.locateItem, {
      itemId: saved.itemId,
    });
    const reasons = { "Marandina da Arco Benderra": "notFound" };
    const name = "Marandina da Arco Benderra";
    const wait = (
      run: string,
      cluesSearched: { name: string; location: string }[],
    ) =>
      saved.t.mutation(internal.placePins.storePins, {
        itemId: saved.itemId,
        version: JSON.stringify([run, ["Lisbon"]]),
        found: [],
        cluesSearched,
        retrying: [name],
      });
    await wait("run-1", [{ name, location: "Chiado" }]);
    await wait("run-0", []);
    expect((await outcome(saved)).reasons).toEqual(reasons);
    await wait("run-1", []);
    expect((await outcome(saved)).reasons).toEqual({});
  });

  it("keeps the current reason when a lookup for an older location lands late", async () => {
    await withMaps("Lisbon");
    const saved = await save("Lisbon", ["Micho"]);
    const relocate = (location: string) =>
      saved.t.run((ctx) =>
        ctx.db.patch(saved.itemId as Id<"items">, {
          placeLocations: [{ name: "Micho", location }],
        }),
      );
    await relocate("Chiado");
    const old = await saved.t.query(internal.placePins.toLocate, {
      itemId: saved.itemId,
    });
    await relocate("Alfama");
    const settle = (
      cluesSearched: { name: string; location: string }[],
      late: boolean,
    ) =>
      saved.t.mutation(internal.placePins.storePins, {
        itemId: saved.itemId,
        version: old!.version,
        found: late ? [{ name: "Micho", lat: 43.7858, lng: -85.5028 }] : [],
        cluesSearched,
        lookup: { searched: ["Micho"], farAway: [], unanswered: [] },
      });
    await settle(old!.locations, true);
    expect((await outcome(saved)).reasons).toEqual({});
    await settle([{ name: "Micho", location: "Alfama" }], false);
    await settle(old!.locations, true);
    expect((await outcome(saved)).reasons).toEqual({ Micho: "notFound" });
  });

  it.each(["Marandina da Arco Benderra", "Micho"])(
    "reports an outage while reprocessing instead of the earlier reason for %s",
    async (name) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.spyOn(console, "error").mockImplementation(() => {});
      await withMaps("Paris");
      const saved = await save("Paris", ["PNY", "Blend", "Bomaye", name]);
      await saved.t.action(internal.placePins.locateItem, {
        itemId: saved.itemId,
      });
      expect((await outcome(saved)).unplaced).toEqual([name]);
      await saved.t.run((ctx) =>
        ctx.db.patch(saved.itemId as Id<"items">, { processingRunId: "run-2" }),
      );
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string) =>
          new URL(input).pathname === "/v1/token"
            ? Response.json({ accessToken: "maps", expiresInSeconds: 1800 })
            : new Response("", { status: 503 }),
        ),
      );
      vi.useFakeTimers();
      await saved.t.action(internal.placePins.locateItem, {
        itemId: saved.itemId,
      });
      await saved.t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
      expect((await outcome(saved)).reasons).toEqual({ [name]: "noAnswer" });
    },
  );

  it.each([
    ["the same run", "run-1"],
    ["a new run", "run-2"],
  ])(
    "does not carry a distant match into %s that finds nothing for a new location",
    async (_case, processingRunId) => {
      await withMaps("Paris");
      const saved = await save("Paris", ["PNY", "Blend", "Bomaye", "Micho"]);
      await saved.t.action(internal.placePins.locateItem, {
        itemId: saved.itemId,
      });
      expect((await outcome(saved)).reasons).toEqual({ Micho: "farAway" });
      await saved.t.run((ctx) =>
        ctx.db.patch(saved.itemId as Id<"items">, {
          processingRunId,
          placeLocations: [{ name: "Micho", location: "Pigalle" }],
        }),
      );
      vi.stubGlobal("fetch", apple("Paris", { Micho: { kind: "unknown" } }));
      await saved.t.action(internal.placePins.locateItem, {
        itemId: saved.itemId,
      });
      expect((await outcome(saved)).reasons).toEqual({ Micho: "notFound" });
    },
  );

  it("does not call a nearby match too far when the save has no room for its pin", async () => {
    await withMaps("Lisbon");
    const names = Array.from(
      { length: 30 },
      (_, i) => `Tasca ${"abcdefghijklmnopqrstuvwxyzABCD"[i]}${i}x`,
    );
    const saved = await save("Lisbon", names);
    await saved.t.run((ctx) =>
      ctx.db.patch(saved.itemId as Id<"items">, {
        intents: [{ kind: "open_maps", label: "Map", value: "Rocco" }],
        placePins: [{ name: "Rocco", ...CENTRES.Lisbon, city: "Lisbon" }],
      }),
    );
    await saved.t.action(internal.placePins.locateItem, {
      itemId: saved.itemId,
    });
    const result = await outcome(saved);
    expect(result.item?.placePins).toHaveLength(30);
    expect(result.reasons).toEqual({});
    await saved.t.mutation(internal.placePins.storePins, {
      itemId: saved.itemId,
      version: JSON.stringify(["run-1", ["Lisbon"]]),
      found: [{ name: names[29], ...CENTRES.Lisbon }],
      lookup: { searched: names, farAway: [names[29]], unanswered: [] },
    });
    expect((await outcome(saved)).reasons).toEqual({});
  });

  it("keeps a stored pin outside the named cities when a save in several cities is looked up again", async () => {
    await withMaps("Lisbon");
    const saved = await save("Lisbon", [
      "Time Out",
      "Manteigaria",
      "Majestic",
      "Capela dos Ossos",
    ]);
    const lisbon = { ...CENTRES.Lisbon, city: "Lisbon" };
    await saved.t.run((ctx) =>
      ctx.db.patch(saved.itemId as Id<"items">, {
        cities: ["Lisbon", "Porto"],
        placePins: [
          { name: "Time Out", ...lisbon },
          { name: "Manteigaria", ...lisbon },
          { name: "Majestic", lat: 41.1469, lng: -8.6068, city: "Porto" },
          { name: "Capela dos Ossos", lat: 38.5687, lng: -7.9087 },
        ],
      }),
    );
    await saved.t.action(internal.placePins.locateItem, {
      itemId: saved.itemId,
    });
    expect((await outcome(saved)).onMap).toContain("capela dos ossos");
  });

  it.each([
    ["two distant cities", "Porto", { lat: 41.1469, lng: -8.6068 }],
    ["two nearby cities", "Cascais", { lat: 38.6979, lng: -9.4215 }],
  ])(
    "pins every stop of a trip that leaves %s, however far",
    async (_case, second, at) => {
      const places = ["Time Out", "Manteigaria", "Majestic"];
      const found: Record<string, LatLng & { locality: string }> = {
        "Time Out": { ...CENTRES.Lisbon, locality: "Lisbon" },
        Manteigaria: { ...CENTRES.Lisbon, locality: "Lisbon" },
        Majestic: { ...at, locality: second },
        "Capela dos Ossos": { lat: 38.5687, lng: -7.9087, locality: "Évora" },
        "Jemaa el-Fnaa": { lat: 31.6258, lng: -7.9891, locality: "Marrakesh" },
      };
      await withMaps("Lisbon");
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string) => {
          const url = new URL(input);
          if (url.pathname === "/v1/token")
            return Response.json({
              accessToken: "maps",
              expiresInSeconds: 1800,
            });
          const name = (url.searchParams.get("q") ?? "").split(",")[0].trim();
          const { lat, lng, locality } = found[name];
          return Response.json({
            results: [
              {
                name,
                id: `ID-${name}`,
                poiCategory: "Restaurant",
                coordinate: { latitude: lat, longitude: lng },
                structuredAddress: { locality, thoroughfare: "Rua" },
              },
            ],
          });
        }),
      );
      const saved = await save("Lisbon", [
        ...places,
        "Capela dos Ossos",
        "Jemaa el-Fnaa",
      ]);
      await saved.t.run((ctx) =>
        ctx.db.patch(saved.itemId as Id<"items">, {
          cities: ["Lisbon", second],
        }),
      );
      await saved.t.action(internal.placePins.locateItem, {
        itemId: saved.itemId,
      });
      const result = await outcome(saved);
      expect(result.item?.placePins).toHaveLength(5);
      expect(result.reasons).toEqual({});
    },
  );

  it("gives no reason for a stored pin a later lookup removes without searching it", async () => {
    await withMaps("Lisbon", {
      Evora: { kind: "far", at: [38.5687, -7.9087] },
    });
    const saved = await save("Lisbon", ["Aa", "Bb", "Cc", "Evora"]);
    await saved.t.run((ctx) =>
      ctx.db.patch(saved.itemId as Id<"items">, {
        placeLocations: [{ name: "Evora", location: "Rua da República" }],
        placePins: [
          { name: "Aa", ...CENTRES.Lisbon, city: "Lisbon" },
          { name: "Evora", lat: 38.5687, lng: -7.9087, city: "Lisbon" },
        ],
      }),
    );
    await saved.t.action(internal.placePins.locateItem, {
      itemId: saved.itemId,
    });
    const result = await outcome(saved);
    expect(result.onMap).not.toContain("evora");
    expect(result.editor.map(({ name }) => name)).toContain("Evora");
    expect(result.reasons).toEqual({});
  });

  it("pins a distant match and clears its reason once an edit gives the save a second city", async () => {
    await withMaps("Mexico City");
    const saved = await save("Mexico City", [
      "Contramar",
      "Maizajo",
      "Balter Bar",
      "Grutas Tolantongo",
    ]);
    await saved.t.action(internal.placePins.locateItem, {
      itemId: saved.itemId,
    });
    expect((await outcome(saved)).reasons).toEqual({
      "Grutas Tolantongo": "farAway",
    });
    const current = await saved.owner.query(api.placeCorrections.getPlaces, {
      itemId: saved.itemId,
    });
    vi.useFakeTimers();
    await saved.owner.mutation(api.placeCorrections.savePlaces, {
      itemId: saved.itemId,
      version: current!.version,
      places: current!.places.map((place) =>
        place.name === "Contramar" ? { ...place, city: "Coyoacan" } : place,
      ),
    });
    await saved.t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
    const after = await outcome(saved);
    expect(after.onMap).toContain("grutas tolantongo");
    expect(after.reasons).toEqual({});
  });

  const lisbonPins = ["Rocco", "Picapau", "Alba"].map((name) => ({
    name,
    lat: CENTRES.Lisbon.lat + spread(name),
    lng: CENTRES.Lisbon.lng + spread(`${name}.`),
    city: "Lisbon",
  }));

  async function withReply(
    name: string,
    reply: (url: URL) => Response,
    others: string[],
    pinned: number,
  ) {
    await withMaps("Lisbon");
    const answer = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: string) => {
      const url = new URL(input);
      return url.searchParams.get("q")?.startsWith(name)
        ? reply(url)
        : answer(input);
    });
    const saved = await save("Lisbon", [...others, name]);
    await saved.t.run((ctx) =>
      ctx.db.patch(saved.itemId, { placePins: lisbonPins.slice(0, pinned) }),
    );
    const look = async () => {
      await saved.t.action(internal.placePins.locateItem, {
        itemId: saved.itemId,
      });
      const jobs = await saved.t.run((ctx) =>
        ctx.db.system.query("_scheduled_functions").collect(),
      );
      return { ...(await outcome(saved)), jobs };
    };
    return { saved, look, answer };
  }

  const far = (name: string) => () =>
    Response.json({
      results: [
        {
          name,
          id: "far",
          poiCategory: "Restaurant",
          coordinate: { latitude: 48.85, longitude: 2.35 },
        },
      ],
    });
  const nothing = () => Response.json({ results: [] });
  const second = (url: URL) =>
    url.searchParams.get("resultTypeFilter") === "Poi";
  const SETS: [string, string[], number][] = [
    ["three pins already stored", ["Rocco", "Picapau", "Alba"], 3],
    ["one of three pins stored", ["Rocco", "Picapau", "Alba"], 1],
    ["a first import", ["Rocco", "Picapau", "Alba"], 0],
  ];

  describe.each(SETS)("with %s", (_set, others, pinned) => {
    it.each<[string, (url: URL) => Response]>([
      ["refuses with 400", () => new Response("", { status: 400 })],
      ["refuses with 401", () => new Response("", { status: 401 })],
      ["refuses with 403", () => new Response("", { status: 403 })],
      ["sends broken JSON", () => new Response("<html>")],
      ["sends JSON without results", () => Response.json({ error: {} })],
      [
        "answers one search and refuses the other",
        (url) => (second(url) ? new Response("", { status: 403 }) : nothing()),
      ],
      [
        "breaks one search and answers the other",
        (url) => (second(url) ? nothing() : new Response("<html>")),
      ],
    ])(
      "does not claim there is no match when Apple %s",
      async (_case, reply) => {
        const { look, answer } = await withReply(
          "Micho",
          reply,
          others,
          pinned,
        );
        const failed = await look();
        expect(failed.reasons).toEqual({ Micho: "noAnswer" });
        expect(failed.jobs).toEqual([]);
        vi.stubGlobal("fetch", async (input: string) =>
          new URL(input).pathname === "/v1/token" ? answer(input) : nothing(),
        );
        expect((await look()).reasons).toEqual({ Micho: "notFound" });
      },
    );

    it("does not call another venue's distance the reason a place is missing", async () => {
      const { look } = await withReply(
        "Micho",
        far("Angelina"),
        others,
        pinned,
      );
      const result = await look();
      expect(result.onMap).not.toContain("micho");
      expect(result.reasons).toEqual({ Micho: "notFound" });
    });

    it.each(["Micho", "Micho Opera"])(
      "still says a distant %s is too far",
      async (name) => {
        const { look } = await withReply("Micho", far(name), others, pinned);
        expect((await look()).reasons).toEqual({ Micho: "farAway" });
      },
    );
  });

  it.each<[string, (near: boolean) => Response, string]>([
    [
      "answers the nearby search after refusing the first",
      (near) => (near ? nothing() : new Response("", { status: 403 })),
      "notFound",
    ],
    [
      "refuses the nearby search after answering the first",
      (near) => (near ? new Response("", { status: 403 }) : nothing()),
      "noAnswer",
    ],
  ])("goes by the last search when Apple %s", async (_case, reply, reason) => {
    const searches: boolean[] = [];
    const { look } = await withReply(
      "Micho",
      (url) => {
        searches.push(url.searchParams.has("searchLocation"));
        return reply(url.searchParams.has("searchLocation"));
      },
      ["Rocco", "Picapau", "Alba"],
      0,
    );
    const result = await look();
    expect([searches[0], searches.at(-1)]).toEqual([false, true]);
    expect(result.reasons).toEqual({ Micho: reason });
    expect(result.jobs).toEqual([]);
  });

  describe.each(["Angelina", "Micho"])(
    "when a later lookup removes the distant %s pinned as Micho",
    (venue) => {
      async function firstLookup(places: string[], failing?: string) {
        const setup = await withReply("Micho", far(venue), places, 0);
        const reply = globalThis.fetch;
        let down = failing !== undefined;
        vi.stubGlobal("fetch", async (input: string) =>
          down && new URL(input).searchParams.get("q")?.startsWith(failing!)
            ? new Response("", { status: 503 })
            : reply(input),
        );
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const first = await setup.look();
        expect(first.item?.placePins?.map(({ name }) => name)).toContain(
          "Micho",
        );
        expect(first.reasons).toEqual({});
        return { ...setup, recover: () => (down = false) };
      }

      const settled = venue === "Micho" ? "farAway" : "notFound";

      it("gives no reason until it is searched again: places arriving later", async () => {
        const { saved, look } = await firstLookup(["Rocco"]);
        await saved.t.run((ctx) =>
          ctx.db.patch(saved.itemId, {
            places: ["Rocco", "Micho", "Picapau", "Alba"],
          }),
        );
        const after = await look();
        expect(after.onMap).toEqual(new Set(["rocco", "picapau", "alba"]));
        expect(after.editor.map(({ name }) => name)).toContain("Micho");
        expect(after.reasons).toEqual({});
        expect((await look()).reasons).toEqual({ Micho: settled });
      });

      it("gives no reason until it is searched again: another place's retry", async () => {
        vi.useFakeTimers();
        const { saved, look, recover } = await firstLookup(
          ["Rocco", "Picapau"],
          "Picapau",
        );
        recover();
        await saved.t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
        const after = await outcome(saved);
        expect(after.onMap).toEqual(new Set(["rocco", "picapau"]));
        expect(after.editor.map(({ name }) => name)).toContain("Micho");
        expect(after.reasons).toEqual({});
        expect((await look()).reasons).toEqual({ Micho: settled });
      });
    },
  );
});
