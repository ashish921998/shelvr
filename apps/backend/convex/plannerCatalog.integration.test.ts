import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FunctionArgs } from "convex/server";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { seedLisbon } from "./placeImportPreview.test.helpers";
import {
  insertSave,
  newConvexTest,
  setTestConsent,
  signedInUser,
  type TestBackend,
} from "./test.setup";

const editor = internal.placeEditor;
type Draft = FunctionArgs<typeof editor.previewVenue>["draft"];
type Planning = Omit<
  FunctionArgs<typeof editor.savePlanning>,
  "placeId" | "revision"
>;

const NOW = Date.UTC(2026, 11, 25, 12);
const YEAR = 365 * 24 * 60 * 60_000;
const SOURCE = "https://venue.example/visit";
const WORDS = {
  vibes: ["romantic"],
  occasions: ["date_night"],
  groups: ["couple"],
  dayparts: ["evening"],
};
const VENUES = [
  { name: "Tasca Inventada", kind: "food", type: "restaurant", steps: 0 },
  { name: "Copo Imaginado", kind: "drinks", type: "bar", steps: 2 },
  { name: "Grelha Fictícia", kind: "food", type: "restaurant", steps: 4 },
  { name: "Adega Sonhada", kind: "drinks", type: "bar", steps: 6 },
  { name: "Cozinha Pendente", kind: "food", type: "restaurant", steps: 3 },
] as const;
const APPROVED = VENUES.slice(0, 4).map(({ name }) => name);
const UNAPPROVED = "Cozinha Pendente";
const FOOD = ["Tasca Inventada", "Grelha Fictícia"];
const DRINKS = ["Copo Imaginado", "Adega Sonhada"];
const WHEN = { date: "2027-07-09", classic: 19 * 60, lowkey: 10 * 60 };

async function open(t: TestBackend, placeId: Id<"places">) {
  const venue = await t.query(editor.venue, { placeId });
  if (venue === null) throw new Error("No venue");
  return venue;
}

async function change(
  t: TestBackend,
  placeId: Id<"places">,
  planning: Planning,
) {
  const { revision } = await open(t, placeId);
  const outcome = await t.mutation(editor.savePlanning, {
    placeId,
    revision,
    ...planning,
  });
  if (outcome.kind !== "saved") throw new Error(JSON.stringify(outcome));
}

async function addVenue(
  t: TestBackend,
  draft: Draft,
  closes: number,
  {
    opens = 12 * 60,
    ...facts
  }: {
    opens?: number;
    visitMinutes?: { min: number; max: number };
  } = {},
) {
  const { confirmation, problems } = await t.query(editor.previewVenue, {
    draft,
  });
  if (confirmation === undefined) throw new Error(problems.join());
  const created = await t.mutation(editor.createVenue, { draft, confirmation });
  if (created.kind !== "saved") throw new Error(created.kind);
  const { placeId, revision } = created.venue;
  const saved = await t.mutation(editor.saveFacts, {
    placeId,
    revision,
    sourceUrl: SOURCE,
    facts: {
      operatingStatus: "open",
      hours: {
        weekly: [1, 2, 3, 4, 5, 6, 7].map((day) => ({
          day,
          ranges: [{ opens, closes }],
        })),
      },
      ...facts,
    },
  });
  if (saved.kind !== "saved") throw new Error(JSON.stringify(saved));
  return placeId;
}

async function setup() {
  const base = newConvexTest();
  const cityId = await seedLisbon(base);
  const ids = new Map<string, Id<"places">>();
  for (const { name, kind, type, steps } of VENUES) {
    const placeId = await addVenue(
      base,
      {
        name,
        kind,
        type,
        cityId,
        lat: 38.711 + steps * 0.001,
        lng: -9.142,
        address: `Rua Inventada ${steps + 1}`,
        neighborhood: null,
        postalCode: null,
        cuisine: null,
        sourceUrl: SOURCE,
      },
      name === "Copo Imaginado" ? 22 * 60 + 20 : 26 * 60,
    );
    ids.set(name, placeId);
    await change(base, placeId, {
      words: WORDS,
      ...(name === UNAPPROVED ? {} : { approved: true }),
    });
  }
  const { t, userId } = await signedInUser(base, {
    email: "person@example.com",
    pro: true,
  });
  await base.run((ctx) => setTestConsent(ctx, userId, "declined"));
  const idOf = (name: string) => {
    const id = ids.get(name);
    if (id === undefined) throw new Error(name);
    return id;
  };
  return { base, t, userId, idOf };
}

type Person = Awaited<ReturnType<typeof setup>>["t"];

const date = (t: Person) =>
  t.action(api.datePlans.makeDatePlan, {
    city: "Lisbon",
    kind: "classic",
    curated: true,
    when: WHEN,
  });

const kinds = (t: Person) =>
  t.query(api.datePlanData.listDateKinds, { city: "Lisbon", curated: true });

async function trip(t: Person, startDate?: string) {
  const made = await t.action(api.tripPlanner.createTripPlan, {
    city: "Lisbon",
    days: 2,
    pace: "balanced",
    interests: ["food", "drinks"],
    ...(startDate !== undefined ? { startDate } : {}),
  });
  if (made.tripId === null) return { made, stops: [] };
  const plan = await t.query(api.tripPlannerData.getTripPlan, {
    tripId: made.tripId,
  });
  return {
    made,
    stops: [...(plan?.days.flat() ?? []), ...(plan?.unplanned ?? [])],
  };
}

const named = (stops: readonly { name: string }[]) =>
  stops.map(({ name }) => name).sort();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.stubEnv("APPLE_MAPS_PRIVATE_KEY", "set-but-must-not-be-used");
  vi.stubEnv("APPLE_MAPS_KEY_ID", "KEY1");
  vi.stubEnv("APPLE_MAPS_TEAM_ID", "TEAM1");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("no outside calls");
    }),
  );
});

afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("venues approved in the editor, for someone with no saves who declined AI", () => {
  it("plan nothing while both controls are off", async () => {
    const { t } = await setup();
    expect(await kinds(t)).toEqual([]);
    expect(
      await t.query(api.datePlanData.curatedCity, { name: "Lisbon" }),
    ).toEqual({ open: false, city: null });
    expect(await date(t)).toEqual({
      status: "no_anchor",
      city: "Lisbon",
      kind: "classic",
      stops: [],
      evenings: [],
    });
    expect((await trip(t)).made).toEqual({
      tripId: null,
      saves: 0,
      suggested: 0,
    });
  });

  it("make a date with swaps once dates are on, and leave trips off", async () => {
    vi.stubEnv("DATE_CATALOG_ENABLED", "true");
    const { t } = await setup();
    expect(await kinds(t)).toEqual(["classic"]);
    expect(
      await t.query(api.datePlanData.curatedCity, { name: "lisboa" }),
    ).toEqual({ open: true, city: "Lisbon" });
    const plan = await date(t);
    expect(plan.status).toBe("ready");
    expect(named(plan.stops)).toEqual([...APPROVED].sort());
    expect(new Set(plan.stops.map(({ source }) => source))).toEqual(
      new Set(["catalog"]),
    );
    expect(plan.evenings).toHaveLength(4);
    for (const { first, second } of plan.evenings) {
      expect(FOOD).toContain(plan.stops[first].name);
      expect(DRINKS).toContain(plan.stops[second].name);
    }
    expect((await trip(t)).made.tripId).toBeNull();
  });

  it("make a trip once trips are on, and leave dates off", async () => {
    vi.stubEnv("TRIP_CATALOG_ENABLED", "true");
    const { t } = await setup();
    const { made, stops } = await trip(t, WHEN.date);
    expect(made).toMatchObject({ saves: 0, suggested: 4 });
    expect(named(stops)).toEqual([...APPROVED].sort());
    expect(new Set(stops.map(({ source }) => source))).toEqual(
      new Set(["suggested"]),
    );
    expect(await kinds(t)).toEqual([]);
    expect((await date(t)).status).toBe("no_anchor");
  });

  it.each([
    { closes: "09:30", min: 15, max: 30, fits: false },
    { closes: "10:59", min: 15, max: 30, fits: false },
    { closes: "11:00", min: 15, max: 30, fits: true },
    { closes: "11:29", min: 150, max: 180, fits: false },
    { closes: "11:30", min: 150, max: 180, fits: true },
  ])(
    "plan a museum closing at $closes with a $min minute minimum: $fits",
    async ({ closes, min, max, fits }) => {
      vi.stubEnv("TRIP_CATALOG_ENABLED", "true");
      const base = newConvexTest();
      const name = "Museu Inventado";
      const [hour, minute] = closes.split(":").map(Number);
      const placeId = await addVenue(
        base,
        {
          name,
          kind: "activities",
          type: "museum",
          cityId: await seedLisbon(base),
          lat: 38.711,
          lng: -9.142,
          address: "Rua Inventada 1",
          neighborhood: null,
          postalCode: null,
          cuisine: null,
          sourceUrl: SOURCE,
        },
        hour * 60 + minute,
        { opens: 9 * 60, visitMinutes: { min, max } },
      );
      await change(base, placeId, { words: WORDS, approved: true });
      const { t, userId } = await signedInUser(base, {
        email: "person@example.com",
        pro: true,
      });
      await base.run((ctx) => setTestConsent(ctx, userId, "declined"));
      const { tripId } = await t.action(api.tripPlanner.createTripPlan, {
        city: "Lisbon",
        days: 1,
        pace: "easy",
        interests: ["culture"],
        startDate: "2027-01-11",
      });
      if (tripId === null) throw new Error("No trip");
      const plan = await t.query(api.tripPlannerData.getTripPlan, { tripId });
      expect(named(plan?.days.flat() ?? [])).toEqual(fits ? [name] : []);
      expect(named(plan?.unplanned ?? [])).toEqual(fits ? [] : [name]);
    },
  );

  it.each([
    { hours: "20:50-21:50", fits: true },
    { hours: "20:50-21:49", fits: false },
    { hours: "20:51-23:00", fits: false },
    { hours: "18:00-21:10", min: 15, max: 30, fits: false },
    { hours: "18:00-21:50", min: 15, max: 30, fits: true },
  ])(
    "offer a bar open $hours for a second stop from 20:50 to 21:50: $fits",
    async ({ hours, min, max, fits }) => {
      vi.stubEnv("DATE_CATALOG_ENABLED", "true");
      const { base, t, idOf } = await setup();
      const [opens, closes] = hours.split("-").map((time) => {
        const [hour, minute] = time.split(":").map(Number);
        return hour * 60 + minute;
      });
      const placeId = idOf("Copo Imaginado");
      const { revision } = await open(base, placeId);
      const saved = await base.mutation(editor.saveFacts, {
        placeId,
        revision,
        sourceUrl: SOURCE,
        facts: {
          hours: {
            weekly: [1, 2, 3, 4, 5, 6, 7].map((day) => ({
              day,
              ranges: [{ opens, closes }],
            })),
          },
          ...(min !== undefined ? { visitMinutes: { min, max } } : {}),
        },
      });
      expect(saved.kind).toBe("saved");
      expect(named((await date(t)).stops).includes("Copo Imaginado")).toBe(
        fits,
      );
    },
  );

  it("answer an installed app as before with dates on", async () => {
    vi.stubEnv("DATE_CATALOG_ENABLED", "true");
    const { t } = await setup();
    expect(
      await t.query(api.datePlanData.listDateKinds, { city: "Lisbon" }),
    ).toEqual([]);
    expect(
      await t.action(api.datePlans.makeDatePlan, {
        city: "Lisbon",
        kind: "classic",
      }),
    ).toMatchObject({ status: "no_anchor", stops: [] });
  });

  it("leave both planners when approval is taken back or the place is withdrawn", async () => {
    vi.stubEnv("DATE_CATALOG_ENABLED", "true");
    vi.stubEnv("TRIP_CATALOG_ENABLED", "true");
    const { base, t, idOf } = await setup();
    await change(base, idOf("Tasca Inventada"), { approved: false });
    const placeId = idOf("Copo Imaginado");
    const withdraw = async () => {
      const { revision } = await open(base, placeId);
      return await base.mutation(editor.withdraw, { placeId, revision });
    };
    expect(await withdraw()).toEqual({
      kind: "refused",
      problems: ["still_selected"],
    });
    await change(base, placeId, { approved: false });
    expect(await withdraw()).toMatchObject({ kind: "saved" });
    const left = ["Adega Sonhada", "Grelha Fictícia"];
    expect(named((await date(t)).stops)).toEqual(left);
    expect(named((await trip(t)).stops)).toEqual(left);
  });

  it("leave out an approved place hidden after its approval", async () => {
    vi.stubEnv("DATE_CATALOG_ENABLED", "true");
    vi.stubEnv("TRIP_CATALOG_ENABLED", "true");
    const { base, t, idOf } = await setup();
    await base.run((ctx) =>
      ctx.db.patch(idOf("Copo Imaginado"), { status: "hidden" }),
    );
    const left = APPROVED.filter((name) => name !== "Copo Imaginado").sort();
    expect(named((await date(t)).stops)).toEqual(left);
    expect(named((await trip(t)).stops)).toEqual(left);
  });

  it("come after the person's own save", async () => {
    vi.stubEnv("DATE_CATALOG_ENABLED", "true");
    vi.stubEnv("TRIP_CATALOG_ENABLED", "true");
    const { base, t, userId } = await setup();
    const own = "Ramen Guardado";
    const pin = {
      name: own,
      lat: 38.7125,
      lng: -9.142,
      category: "Restaurant",
    };
    await base.run((ctx) =>
      insertSave(ctx, {
        userId,
        type: "link",
        status: "ready",
        title: own,
        cities: ["Lisbon"],
        places: [own],
        placePins: [{ ...pin, city: "Lisbon" }],
        url: "https://example.com/save",
        tags: [],
        searchText: own,
      }),
    );
    const plan = await date(t);
    expect(plan.evenings.length).toBeGreaterThan(0);
    for (const { first, second } of plan.evenings) {
      expect(plan.stops[first]).toMatchObject({ name: own, source: "save" });
      expect(DRINKS).toContain(plan.stops[second].name);
    }
    const { made, stops } = await trip(t);
    expect(made.saves).toBe(1);
    expect(stops.find(({ name }) => name === own)?.source).toBe("save");
    expect(named(stops)).not.toContain(UNAPPROVED);
  });

  it.each(["Tasca Inventada", "Tasca Inventada Lisboa"])(
    "leave out a place visited as %s under another pin, even once its save is gone",
    async (name) => {
      vi.stubEnv("DATE_CATALOG_ENABLED", "true");
      vi.stubEnv("TRIP_CATALOG_ENABLED", "true");
      const { base, t, userId } = await setup();
      const spot = { lat: 38.7111, lng: -9.142, appleId: "I0000000001" };
      const itemId = await base.run((ctx) =>
        insertSave(ctx, {
          userId,
          type: "link",
          status: "ready",
          title: name,
          cities: ["Lisbon"],
          places: [name],
          placePins: [
            { ...spot, name, city: "Lisbon", category: "Restaurant" },
          ],
          url: "https://example.com/save",
          tags: [],
          searchText: name,
        }),
      );
      await t.mutation(api.placeVisits.setVisited, {
        itemId,
        name,
        visited: true,
        spot,
      });
      const check = async () => {
        const { stops } = await date(t);
        expect(named(stops)).toContain("Grelha Fictícia");
        expect(named(stops)).not.toContain("Tasca Inventada");
        const planned = await trip(t);
        expect(named(planned.stops)).toContain("Grelha Fictícia");
        expect(named(planned.stops)).not.toContain("Tasca Inventada");
      };
      await check();
      await t.mutation(api.items.deleteItem, { id: itemId });
      await check();
    },
  );

  it("leave out what the person removed", async () => {
    vi.stubEnv("DATE_CATALOG_ENABLED", "true");
    vi.stubEnv("TRIP_CATALOG_ENABLED", "true");
    const { base, t, userId } = await setup();
    await base.run((ctx) =>
      ctx.db.insert("placeRemovals", {
        userId,
        name: "Tasca Inventada",
        city: "Lisbon",
        lat: 38.711,
        lng: -9.142,
      }),
    );
    const left = APPROVED.filter((name) => name !== "Tasca Inventada").sort();
    expect(named((await date(t)).stops)).toEqual(left);
    expect(named((await trip(t)).stops)).toEqual(left);
  });

  it("use a venue nobody touched for years only after a fresh Pick", async () => {
    vi.stubEnv("DATE_CATALOG_ENABLED", "true");
    vi.stubEnv("TRIP_CATALOG_ENABLED", "true");
    const { base, t, idOf } = await setup();
    const placeId = idOf("Tasca Inventada");
    await base.run(async (ctx) => {
      const old = NOW - 3 * YEAR;
      await ctx.db.patch(placeId, {
        addedAt: old,
        updatedAt: old,
        verifiedAt: old,
      });
    });
    const without = APPROVED.filter((name) => name !== "Tasca Inventada");
    expect(named((await date(t)).stops)).toEqual(without.sort());
    expect(named((await trip(t, WHEN.date)).stops)).toEqual(without.sort());
    await change(base, placeId, { pick: true });
    expect(named((await date(t)).stops)).toEqual([...APPROVED].sort());
    expect(named((await trip(t, WHEN.date)).stops)).toEqual(
      [...APPROVED].sort(),
    );
  });
});
