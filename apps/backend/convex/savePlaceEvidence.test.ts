import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { restrictedVenues } from "./restrictedVenues.test.helpers";
import {
  asHistory,
  backfill,
  controls,
  preview,
} from "./savePlaceBackfill.test.helpers";
import {
  audit,
  cafe,
  confirmation,
  confirmed,
  linksOfSave,
  pin,
  reconcile,
  runLinkJobs,
  saveConfirmed,
  savePlacesOf,
  SPOT,
} from "./savePlaceLinks.test.helpers";
import {
  newConvexTest,
  signedInUser,
  storeCurrentPins,
  type TestBackend,
} from "./test.setup";

vi.mock("./model/appleSigning", () => ({ signEs256Jwt: async () => "signed" }));

const PATHS = ["live", "audit", "backfill"] as const;
type Path = (typeof PATHS)[number];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 27) });
  controls("true", "true");
  for (const level of ["log", "warn", "error"] as const)
    vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function linkBy(path: Path, t: TestBackend) {
  if (path === "live") return await runLinkJobs(t);
  if (path === "audit") {
    controls("true", "", "");
    await runLinkJobs(t);
    controls("true", "true");
    return await audit(t);
  }
  expect((await backfill(t)).state).toBe("finished");
}

const givenFor = <T>(path: Path, write: () => Promise<T>): Promise<T> =>
  path === "backfill" ? asHistory(write) : write();

const itemOf = async (t: TestBackend, itemId: Id<"items">) =>
  (await t.run((ctx) => ctx.db.get(itemId)))!;

describe("a name that is longer than the app's matching key", () => {
  const LONG = "The Blue Garden ".repeat(5);
  const hotel = {
    name: `${LONG}Hotel`,
    id: "I77",
    poiCategory: "Hotel",
    country: "Portugal",
    structuredAddress: { locality: "Lisbon" },
    coordinate: { latitude: SPOT.lat, longitude: SPOT.lng },
  };

  function appleAnswers(...results: object[]) {
    for (const name of ["PRIVATE_KEY", "KEY_ID", "TEAM_ID"])
      vi.stubEnv(`APPLE_MAPS_${name}`, "test");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) =>
        Response.json(
          new URL(input).pathname === "/v1/token"
            ? { accessToken: "maps" }
            : { results },
        ),
      ),
    );
  }

  async function lookedUp(
    path: Path,
    name: string,
    lookup: "identifyPins" | "locateItem",
  ) {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    const itemId = await givenFor(path, async () => {
      controls("true", "", "");
      const isPicked = lookup === "identifyPins";
      const id = await savePlacesOf(t, userId, isPicked ? [pin(name)] : [], {
        places: isPicked ? [name] : undefined,
        intents: [{ kind: "open_maps", label: "Map", value: name }],
      });
      await t.action(internal.placePins[lookup], { itemId: id });
      return id;
    });
    return { t, userId, itemId };
  }

  describe.each(["identifyPins", "locateItem"] as const)("%s", (lookup) => {
    it.each(PATHS)(
      "is no proof of another long name, and shares nothing in the %s path",
      async (path) => {
        appleAnswers(hotel);
        const { t, userId, itemId } = await lookedUp(
          path,
          `${LONG}Residence`,
          lookup,
        );
        const item = await itemOf(t, itemId);
        expect(item.placePins).toMatchObject([
          { appleId: "I77", category: "Hotel" },
        ]);
        expect(item.confirmedPlaces ?? []).toEqual([]);
        controls("true", "true");
        await linkBy(path, t);
        expect(await restrictedVenues(t)).toEqual([]);
        await saveConfirmed(t, userId, [cafe("Orchid", "I77")]);
        await runLinkJobs(t);
        await reconcile(t, itemId);
        expect(await restrictedVenues(t)).toHaveLength(1);
        const [link] = await linksOfSave(t, itemId);
        expect(link).toMatchObject({ resolution: "candidate", appleId: "I77" });
        expect(link.restrictedVenueId).toBeUndefined();
      },
    );

    it("is proof of the same long name", async () => {
      appleAnswers(hotel);
      const { t, itemId } = await lookedUp("audit", hotel.name, lookup);
      expect((await itemOf(t, itemId)).confirmedPlaces).toHaveLength(1);
      await linkBy("audit", t);
      expect(await restrictedVenues(t)).toHaveLength(1);
    });
  });
});

describe("an answer for a name that differs after the first 80 characters", () => {
  const LONG = "The Blue Garden ".repeat(5);
  const hotel = pin(`${LONG}Hotel`, "I77", { category: "Hotel" });
  const home = { ...hotel, name: `${LONG}Residence` };
  const [{ venue }] = confirmation(hotel);
  const confirming = (name: string) => [{ name, venue }];

  async function saved(name: string) {
    const t = newConvexTest();
    const { userId } = await signedInUser(t);
    const itemId = await savePlacesOf(t, userId, [], { places: [name] });
    return { t, itemId };
  }

  it("does not confirm the pin that keeps its own name", async () => {
    const { t, itemId } = await saved(home.name);
    await storeCurrentPins(t, { itemId, found: [home] });
    await t.run((ctx) => ctx.db.patch(itemId, { placesEdited: true }));
    await storeCurrentPins(t, {
      itemId,
      found: [hotel],
      confirmed: confirming(hotel.name),
    });
    const { placePins, confirmedPlaces = [] } = await itemOf(t, itemId);
    expect(placePins).toMatchObject([{ name: home.name }]);
    expect(confirmedPlaces).toEqual([]);
  });

  it("removes the evidence it no longer confirms", async () => {
    const { t, itemId } = await saved(hotel.name);
    await storeCurrentPins(t, {
      itemId,
      found: [hotel],
      confirmed: confirming(hotel.name),
    });
    await t.run((ctx) => ctx.db.patch(itemId, { placesEdited: true }));
    expect((await itemOf(t, itemId)).confirmedPlaces).toHaveLength(1);
    await storeCurrentPins(t, { itemId, found: [home] });
    expect((await itemOf(t, itemId)).confirmedPlaces).toEqual([]);
  });
});

describe("a save in many spaces", () => {
  const orchid = cafe("Orchid", "I77");
  const HUGE = 104_000;

  const join = (
    t: TestBackend,
    itemId: Id<"items">,
    labels: readonly string[],
  ) =>
    t.run(async (ctx) => {
      const { userId } = (await ctx.db.get(itemId))!;
      const spaceId = await ctx.db.insert("spaces", {
        userId,
        name: "Trip",
        dynamic: false,
      });
      for (const value of labels)
        await ctx.db.insert("spaceItems", {
          userId,
          spaceId,
          itemId,
          status: "saved",
          intents: [{ kind: "open_maps", label: "Map", value }],
        });
    });

  const huge = Array.from({ length: 90 }, () => "x".repeat(HUGE));
  const many = (count: number, last = "Orchid") => [
    ...Array.from({ length: count - 1 }, () => "Orchid"),
    last,
  ];

  async function inSpaces(
    path: Path,
    labels: readonly string[],
    transactionLimits: true | { bytesRead: number } = true,
  ) {
    const t = newConvexTest({ transactionLimits });
    const { userId } = await signedInUser(t);
    const itemId = await givenFor(path, () =>
      saveConfirmed(t, userId, [orchid]),
    );
    await join(t, itemId, labels);
    return { t, userId, itemId };
  }

  it("keeps its ordinary link when only live links are on", async () => {
    controls("true", "", "");
    const { t, itemId } = await inSpaces("live", huge);
    await reconcile(t, itemId);
    expect(await linksOfSave(t, itemId)).toMatchObject([
      { resolution: "candidate", name: "Orchid", appleId: "I77" },
    ]);
  });

  it.each(PATHS)(
    "keeps its ordinary link and shares nothing in the %s path",
    async (path) => {
      const { t, itemId } = await inSpaces(path, huge, {
        bytesRead: 5 * 1024 * 1024,
      });
      if (path === "backfill")
        expect((await preview(t)).saves).toMatchObject({
          candidates_category_untrusted: 1,
          newVenues: 0,
        });
      await linkBy(path, t);
      expect(await restrictedVenues(t)).toEqual([]);
      const [link, ...more] = await linksOfSave(t, itemId);
      expect(more).toEqual([]);
      expect(link).toMatchObject({ resolution: "candidate", appleId: "I77" });
      expect(link.restrictedVenueId).toBeUndefined();
    },
  );

  it("does not read them to list the places that wait for a venue", async () => {
    const { t, itemId } = await inSpaces("live", huge, {
      bytesRead: 1024 * 1024,
    });
    controls("true", "", "");
    await t.run((ctx) => ctx.db.patch(itemId, { confirmedPlaces: undefined }));
    await reconcile(t, itemId);
    await t.run((ctx) => ctx.db.patch(itemId, confirmed(orchid)));
    expect(
      (await t.query(internal.savePlaceLinks.candidates, {})).appleIds,
    ).toEqual(["I77"]);
  });

  it.each(PATHS)(
    "judges no part of too many labels in the %s path",
    async (path) => {
      const labels = many(101, "Orchid, 12 Elm Street, Lisbon");
      const { t, itemId } = await inSpaces(path, labels);
      await linkBy(path, t);
      expect(await restrictedVenues(t)).toEqual([]);
      expect(await linksOfSave(t, itemId)).toHaveLength(1);
    },
  );

  it.each<[number, number]>([
    [100, 1],
    [101, 0],
  ])("with %i labels that agree shares %i record", async (count, records) => {
    const { t } = await inSpaces("live", many(count));
    await linkBy("live", t);
    expect(await restrictedVenues(t)).toHaveLength(records);
  });

  it("leaves its shared record once its labels are too many", async () => {
    const { t, itemId } = await inSpaces("live", []);
    await linkBy("live", t);
    expect((await linksOfSave(t, itemId))[0].restrictedVenueId).toBeDefined();
    await join(t, itemId, huge);
    expect((await audit(t)).repairs.repairedSaves).toBe(1);
    expect((await linksOfSave(t, itemId))[0]).toMatchObject({
      resolution: "candidate",
    });
    expect((await linksOfSave(t, itemId))[0].restrictedVenueId).toBe(undefined);
  });

  it("looks up its own places and keeps every pin when its labels are too large to read", async () => {
    const t = newConvexTest({ transactionLimits: true });
    const { userId } = await signedInUser(t);
    const itemId = await savePlacesOf(t, userId, [pin("Ramiro")], {
      places: ["Orchid"],
    });
    for (const labels of [huge, huge, ["Ramiro"]])
      await join(t, itemId, labels);
    const lookup = await t.query(internal.placePins.toLocate, { itemId });
    expect(lookup?.names).toContain("Orchid");
    await storeCurrentPins(t, { itemId, found: [orchid] });
    expect((await itemOf(t, itemId)).placePins).toMatchObject([
      { name: "Ramiro" },
      { name: "Orchid", appleId: "I77" },
    ]);
  });

  it.each<[string, boolean, string[]]>([
    ["of large labels", false, huge],
    ["of large labels", true, huge],
    ["of many labels", false, many(101)],
    ["of many labels", true, many(101)],
  ])(
    "stores the pin of a lookup and no proof because %s (edited: %s)",
    async (_name, placesEdited, labels) => {
      const t = newConvexTest({
        transactionLimits: { bytesRead: 9_000_000 },
      });
      const { userId } = await signedInUser(t);
      const itemId = await savePlacesOf(t, userId, [], {
        places: ["Orchid"],
        placesEdited,
      });
      await join(t, itemId, labels);
      const [{ venue }] = confirmation(orchid);
      const answer = {
        itemId,
        found: [orchid],
        confirmed: [{ name: "Orchid", venue }],
      };
      await storeCurrentPins(t, answer);
      const item = await itemOf(t, itemId);
      expect(item.placePins).toMatchObject([{ appleId: "I77" }]);
      expect(item.confirmedPlaces ?? []).toEqual([]);
    },
  );
});
