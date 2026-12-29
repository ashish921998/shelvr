// @vitest-environment edge-runtime
import { describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import {
  newConvexTest,
  signedInUser,
  storeCurrentPins,
  type TestBackend,
} from "./test.setup";
import { completionPatch } from "./model/settlement";

const original = { name: "Old branch", city: "Lisbon", lat: 38.7, lng: -9.1 };
function removePlace(base: TestBackend, userId: string) {
  return base.run((ctx) =>
    ctx.db.insert("placeRemovals", {
      userId,
      name: original.name,
      city: "lisbon",
      lat: original.lat,
      lng: original.lng,
    }),
  );
}
async function setup(pro = true) {
  const base = newConvexTest();
  const user = await signedInUser(base, { pro });
  const itemId = await base.run((ctx) =>
    ctx.db.insert("items", {
      userId: user.userId,
      type: "link",
      status: "ready",
      title: "Saved places",
      tags: [],
      cities: ["Lisbon"],
      places: [original.name],
      placePins: [original],
      searchText: "old branch lisbon",
    }),
  );
  const data = await user.t.query(api.placeCorrections.getPlaces, { itemId });
  if (!data) throw new Error("Missing save");
  return { base, ...user, itemId, data };
}

describe("place corrections", () => {
  it("replaces a branch, adds a place and updates city and search data", async () => {
    const { base, t, itemId, data } = await setup();
    const next = {
      name: "Correct branch",
      city: "Porto",
      lat: 41.1,
      lng: -8.6,
    };
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: [next, { name: "Cafe", city: "Porto" }],
    });
    const item = await base.run((ctx) => ctx.db.get(itemId));
    expect(item).toMatchObject({
      placesEdited: true,
      cities: ["Porto"],
      places: ["Correct branch", "Cafe"],
      placePins: [next],
    });
    expect(item?.searchText).toContain("correct branch");
    expect(item?.searchText).not.toContain("old branch");
    await expect(
      t.query(api.items.getItem, { id: itemId }),
    ).resolves.not.toBeNull();
  });
  it("hides pin cuisines from the editor and drops the save's cuisines on save", async () => {
    const { base, t, itemId } = await setup();
    await base.run((ctx) =>
      ctx.db.patch(itemId, {
        placeCuisines: [{ name: original.name, cuisine: "burger" }],
        placePins: [{ ...original, cuisine: "burger" }],
      }),
    );
    const data = await t.query(api.placeCorrections.getPlaces, { itemId });
    if (!data) throw new Error("Missing save");
    expect(data.places).toEqual([original]);
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: [{ ...original, name: "Renamed" }],
    });
    const item = await base.run((ctx) => ctx.db.get(itemId));
    expect(item?.placeCuisines).toBeUndefined();
    expect(item?.placePins).toEqual([{ ...original, name: "Renamed" }]);
  });
  it("keeps removals through a delayed pin lookup and reprocessing", async () => {
    const { base, t, itemId, data } = await setup();
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: [],
    });
    await storeCurrentPins(base, {
      itemId,
      found: [original],
    });
    const item = await base.run((ctx) => ctx.db.get(itemId));
    if (!item) throw new Error("Missing save");
    expect(item.placePins).toEqual([]);
    const patch = completionPatch(
      item,
      {
        reading: {},
        classification: {
          description: "Read again",
          tags: [],
          cities: ["Lisbon"],
          places: [original.name],
          intents: [{ kind: "open_maps", label: "Old", value: original.name }],
        },
      },
      true,
    );
    expect(patch).toMatchObject({ cities: [], places: [], intents: [] });
    expect(patch.placePins).toBeUndefined();
  });
  it("pins a kept place from a later lookup without touching the owner's pins", async () => {
    const { base, t, itemId, data } = await setup();
    const chosen = { name: "Chosen", city: "Lisbon", lat: 38.71, lng: -9.14 };
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: [chosen, { name: "Bakery", city: "Lisbon" }],
    });
    await storeCurrentPins(base, {
      itemId,
      found: [
        { name: "Bakery", city: "Lisbon", lat: 38.72, lng: -9.15 },
        { name: "Chosen", city: "Lisbon", lat: 38.8, lng: -9.2 },
        original,
      ],
    });
    const item = await base.run((ctx) => ctx.db.get(itemId));
    expect(item?.placePins).toEqual([
      chosen,
      { name: "Bakery", city: "Lisbon", lat: 38.72, lng: -9.15 },
    ]);
    expect(item?.places).toEqual(["Chosen", "Bakery"]);
    expect(item?.searchText).toContain("bakery");
  });
  it("keeps an owner's far-away pin when a lookup lands beside others", async () => {
    const { base, t, itemId, data } = await setup();
    const far = { name: "Far", city: "Lisbon", lat: 41.1, lng: -8.6 };
    const near = [
      { name: "One", city: "Lisbon", lat: 38.71, lng: -9.14 },
      { name: "Two", city: "Lisbon", lat: 38.72, lng: -9.15 },
      { name: "Three", city: "Lisbon", lat: 38.73, lng: -9.16 },
    ];
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: [far, near[0], near[1], { name: "Three", city: "Lisbon" }],
    });
    await storeCurrentPins(base, {
      itemId,
      found: [near[2]],
    });
    const item = await base.run((ctx) => ctx.db.get(itemId));
    expect(item?.placePins).toEqual([far, near[0], near[1], near[2]]);
  });
  it("drops a lookup's stray match for a kept place", async () => {
    const { base, t, itemId, data } = await setup();
    const near = [
      { name: "One", city: "Lisbon", lat: 38.71, lng: -9.14 },
      { name: "Two", city: "Lisbon", lat: 38.72, lng: -9.15 },
      { name: "Three", city: "Lisbon", lat: 38.73, lng: -9.16 },
    ];
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: [...near, { name: "Namesake", city: "Lisbon" }],
    });
    await storeCurrentPins(base, {
      itemId,
      found: [{ name: "Namesake", city: "Lisbon", lat: 41.1, lng: -8.6 }],
    });
    const item = await base.run((ctx) => ctx.db.get(itemId));
    expect(item?.placePins).toEqual(near);
  });
  it("looks up only a kept unpinned place, with its branch, right after saving", async () => {
    const { base, t, userId, itemId, data } = await setup();
    await base.run(async (ctx) => {
      await ctx.db.patch(itemId, {
        places: [original.name, "Bakery"],
        placeLocations: [
          { name: "Bakery", location: "Bairro Alto" },
          { name: original.name, location: "Chiado" },
        ],
      });
      const spaceId = await ctx.db.insert("spaces", {
        userId,
        name: "Lisbon",
      });
      await ctx.db.insert("spaceItems", {
        userId,
        spaceId,
        itemId,
        status: "saved",
        intents: [{ kind: "open_maps", label: "Removed", value: "Removed" }],
      });
    });
    const version = (await t.query(api.placeCorrections.getPlaces, { itemId }))
      ?.version;
    if (!version) throw new Error(`Missing version after ${data.version}`);
    const chosen = { name: "Chosen", city: "Lisbon", lat: 38.71, lng: -9.14 };
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version,
      places: [chosen, { name: "Bakery", city: "Lisbon" }],
    });
    const jobs = await base.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    expect(jobs.map((job) => job.name)).toContain("placePins:locateItem");
    for (const refresh of [undefined, true]) {
      await expect(
        base.query(internal.placePins.toLocate, { itemId, refresh }),
      ).resolves.toMatchObject({
        names: ["Bakery"],
        locations: [{ name: "Bakery", location: "Bairro Alto" }],
      });
    }
  });
  it("schedules no lookup when every chosen place has a pin", async () => {
    const { base, t, itemId, data } = await setup();
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: [{ name: "Chosen", city: "Lisbon", lat: 38.71, lng: -9.14 }],
    });
    const jobs = await base.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    expect(jobs.map((job) => job.name)).not.toContain("placePins:locateItem");
  });
  it("rejects stale edits, invalid pins and more than the supported place count", async () => {
    const { t, itemId, data } = await setup();
    await expect(
      t.mutation(api.placeCorrections.savePlaces, {
        itemId,
        version: data.version,
        places: [{ ...original, lat: 999 }],
      }),
    ).rejects.toThrow();
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: [],
    });
    await expect(
      t.mutation(api.placeCorrections.savePlaces, {
        itemId,
        version: data.version,
        places: [original],
      }),
    ).rejects.toThrow();
  });
  it("does not clear a city or freeze extraction when saving an unchanged empty editor", async () => {
    const { base, t, itemId } = await setup();
    await base.run((ctx) =>
      ctx.db.patch(itemId, { places: undefined, placePins: undefined }),
    );
    const data = await t.query(api.placeCorrections.getPlaces, { itemId });
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data!.version,
      places: [],
    });
    const item = await base.run((ctx) => ctx.db.get(itemId));
    expect(item?.cities).toEqual(["Lisbon"]);
    expect(item?.placesEdited).toBeUndefined();
  });
  it("skips history for an unlocated map link until its city is known", async () => {
    const { base, t, userId, itemId } = await setup();
    const link = {
      kind: "open_maps" as const,
      label: "Map",
      value: original.name,
    };
    await base.run((ctx) =>
      ctx.db.patch(itemId, {
        cities: undefined,
        placePins: undefined,
        places: undefined,
        intents: [link],
      }),
    );
    await removePlace(base, userId);
    const save = await t.run((ctx) =>
      ctx.runQuery(
        api.items.getItem,
        { id: itemId },
        {
          transactionLimits: { databaseQueries: 3 },
        },
      ),
    );
    expect(save?.intents).toEqual([link]);
    await base.run((ctx) => ctx.db.patch(itemId, { cities: [original.city] }));
    expect((await t.query(api.items.getItem, { id: itemId }))?.intents).toEqual(
      [],
    );
  });
  it("still hides a matching pin on a save with no city or place labels", async () => {
    const { base, t, userId, itemId } = await setup();
    await base.run((ctx) =>
      ctx.db.patch(itemId, { cities: undefined, places: undefined }),
    );
    await removePlace(base, userId);
    expect(
      (await t.query(api.items.getItem, { id: itemId }))?.placePins,
    ).toEqual([]);
  });
  it("leaves a removed place out of the editor and shows it again when the owner adds it back", async () => {
    const { base, t, userId, itemId } = await setup();
    await removePlace(base, userId);
    const removed = await t.query(api.placeCorrections.getPlaces, { itemId });
    expect(removed?.places).toEqual([]);
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: removed?.version ?? "",
      places: [original],
    });
    const map = await t.query(api.mapPlaces.listMapPlaces, {});
    expect(map.map((place) => place.name)).toEqual([original.name]);
  });
  it("keeps a removal that applies only to older saves when a newer save keeps the place", async () => {
    const { base, t, userId } = await setup();
    await removePlace(base, userId);
    const newer = await base.run((ctx) =>
      ctx.db.insert("items", {
        userId,
        type: "link",
        status: "ready",
        title: "Newer save",
        tags: [],
        cities: ["Lisbon"],
        places: [original.name, "Cafe"],
        placePins: [original],
        searchText: "old branch cafe lisbon",
      }),
    );
    const data = await t.query(api.placeCorrections.getPlaces, {
      itemId: newer,
    });
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId: newer,
      version: data?.version ?? "",
      places: [original],
    });
    const rows = await base.run((ctx) =>
      ctx.db.query("placeRemovals").collect(),
    );
    expect(rows).toHaveLength(1);
  });
  it("hides a place in the editor only for the owner's removals made after the save", async () => {
    const { base, t, userId, itemId } = await setup();
    const insertSave = (owner: string) =>
      base.run((ctx) =>
        ctx.db.insert("items", {
          userId: owner,
          type: "link",
          status: "ready",
          title: "Saved places",
          tags: [],
          cities: ["Lisbon"],
          places: [original.name],
          placePins: [original],
          searchText: "old branch lisbon",
        }),
      );
    const editor = async (id: typeof itemId) =>
      (await t.query(api.placeCorrections.getPlaces, { itemId: id }))?.places;

    const other = await signedInUser(base, { pro: true });
    await insertSave(other.userId);
    await removePlace(base, other.userId);
    expect(await editor(itemId)).toEqual([original]);

    await removePlace(base, userId);
    const newer = await insertSave(userId);
    expect(await editor(itemId)).toEqual([]);
    expect(await editor(newer)).toEqual([original]);

    await removePlace(base, userId);
    expect(await editor(newer)).toEqual([]);
  });
  it("requires ownership and Pro for changes and search", async () => {
    const { base, t, itemId, data } = await setup(false);
    const other = await signedInUser(base, { pro: true });
    expect(
      await other.t.query(api.placeCorrections.getPlaces, { itemId }),
    ).toBeNull();
    for (const caller of [base, other.t, t]) {
      await expect(
        caller.mutation(api.placeCorrections.savePlaces, {
          itemId,
          version: data.version,
          places: [...data.places, { name: "Cafe", city: "Lisbon" }],
        }),
      ).rejects.toThrow();
      await expect(
        caller.mutation(internal.placeCorrections.claimSearch, { itemId }),
      ).rejects.toThrow();
    }
  });
});

describe("removing places from one save", () => {
  const second = { name: "Bakery", city: "Lisbon", lat: 38.72, lng: -9.15 };
  async function twoPlaces(pro: boolean) {
    const ready = await setup(pro);
    await ready.base.run((ctx) =>
      ctx.db.patch(ready.itemId, {
        places: [original.name, second.name, `${second.name}, Chiado`],
        placePins: [
          { ...original, cuisine: "burger" },
          { ...second, cuisine: "bakery" },
        ],
        placeCuisines: [
          { name: original.name, cuisine: "burger" },
          { name: second.name, cuisine: "bakery" },
        ],
        intents: [
          { kind: "open_maps", label: "Old", value: original.name },
          {
            kind: "open_maps",
            label: "Bakery",
            value: `${second.name}, Lisbon`,
          },
          { kind: "copy", label: "Code", value: "SAVE10" },
        ],
      }),
    );
    const data = await ready.t.query(api.placeCorrections.getPlaces, {
      itemId: ready.itemId,
    });
    if (!data) throw new Error("Missing save");
    return { ...ready, data };
  }
  const without = (places: { name: string }[], ...names: string[]) =>
    places.filter((place) => !names.includes(place.name));
  const label = `${second.name}, Chiado`;

  it("lets a free user remove a place and keeps what the save knew about the rest", async () => {
    const { base, t, itemId, data } = await twoPlaces(false);
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: without(data.places, second.name, label),
    });
    const item = await base.run((ctx) => ctx.db.get(itemId));
    expect(item).toMatchObject({
      placesEdited: true,
      places: [original.name],
      placePins: [{ ...original, cuisine: "burger" }],
      placeCuisines: [{ name: original.name, cuisine: "burger" }],
      intents: [
        { kind: "open_maps", label: "Old", value: original.name },
        { kind: "copy", label: "Code", value: "SAVE10" },
      ],
    });
    const jobs = await base.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    expect(jobs.map((job) => job.name)).not.toContain("placePins:locateItem");
  });
  it("keeps the kept place's cuisine and map link through reprocessing", async () => {
    const { base, t, itemId, data } = await twoPlaces(false);
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: without(data.places, second.name, label),
    });
    const item = await base.run((ctx) => ctx.db.get(itemId));
    if (!item) throw new Error("Missing save");
    const patch = completionPatch(
      item,
      {
        reading: {},
        classification: {
          description: "Read again",
          tags: [],
          cities: ["Lisbon"],
          places: [second.name],
          placeCuisines: [{ name: second.name, cuisine: "bakery" }],
          intents: [
            { kind: "open_maps", label: "Bakery", value: second.name },
            { kind: "copy", label: "Code", value: "SAVE20" },
          ],
        },
      },
      true,
    );
    expect(patch).toMatchObject({
      places: [original.name],
      placeCuisines: [{ name: original.name, cuisine: "burger" }],
      intents: [
        { kind: "copy", label: "Code", value: "SAVE20" },
        { kind: "open_maps", label: "Old", value: original.name },
      ],
    });
  });
  it("does not let a later lookup bring a removed place back", async () => {
    const { base, t, userId, itemId, data } = await twoPlaces(false);
    await base.run(async (ctx) => {
      const spaceId = await ctx.db.insert("spaces", { userId, name: "Lisbon" });
      await ctx.db.insert("spaceItems", {
        userId,
        spaceId,
        itemId,
        status: "saved",
        intents: [{ kind: "open_maps", label: "Bakery", value: second.name }],
      });
    });
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: without(data.places, second.name, label),
    });
    await storeCurrentPins(base, { itemId, found: [second] });
    const item = await base.run((ctx) => ctx.db.get(itemId));
    expect(item?.placePins?.map((pin) => pin.name)).toEqual([original.name]);
  });
  it("keeps a place a map link still waits to find, but not the removed one", async () => {
    const { base, t, userId, itemId, data } = await twoPlaces(false);
    const luso = { name: "Cafe Luso", city: "Lisbon", lat: 38.71, lng: -9.14 };
    await base.run(async (ctx) => {
      const spaceId = await ctx.db.insert("spaces", { userId, name: "Lisbon" });
      await ctx.db.insert("spaceItems", {
        userId,
        spaceId,
        itemId,
        status: "saved",
        intents: [
          { kind: "open_maps", label: "Luso", value: luso.name },
          { kind: "open_maps", label: "Bakery", value: second.name },
        ],
      });
    });
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: without(data.places, second.name, label),
    });
    await storeCurrentPins(base, { itemId, found: [second, luso] });
    const item = await base.run((ctx) => ctx.db.get(itemId));
    expect(item?.places).toEqual([original.name, luso.name]);
    expect(item?.placePins?.map((pin) => pin.name)).toEqual([
      original.name,
      luso.name,
    ]);
  });
  it("does not bring back a removed place through a map link naming its area", async () => {
    const { base, t, itemId, data } = await twoPlaces(false);
    const branch = {
      kind: "open_maps" as const,
      label: "Rato",
      value: `${second.name}, Rato`,
    };
    await base.run(async (ctx) => {
      const item = await ctx.db.get(itemId);
      await ctx.db.patch(itemId, {
        intents: [...(item?.intents ?? []), branch],
      });
    });
    const fresh = await t.query(api.placeCorrections.getPlaces, { itemId });
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: fresh?.version ?? data.version,
      places: without(data.places, second.name, label),
    });
    await storeCurrentPins(base, {
      itemId,
      found: [{ ...second, name: branch.value }],
    });
    const item = await base.run((ctx) => ctx.db.get(itemId));
    expect(item?.places).toEqual([original.name]);
    expect(item?.intents).not.toContainEqual(branch);
    expect(item?.placePins?.map((pin) => pin.name)).toEqual([original.name]);
  });
  const luso = { name: "Cafe Luso", city: "Lisbon", lat: 38.71, lng: -9.14 };
  async function waitingOnLuso(pro: boolean) {
    const ready = await setup(pro);
    await ready.base.run(async (ctx) => {
      const spaceId = await ctx.db.insert("spaces", {
        userId: ready.userId,
        name: "Lisbon",
      });
      await ctx.db.insert("spaceItems", {
        userId: ready.userId,
        spaceId,
        itemId: ready.itemId,
        status: "saved",
        intents: [{ kind: "open_maps", label: "Luso", value: luso.name }],
      });
    });
    return ready;
  }
  it("keeps another branch a map link waits on when one branch is removed", async () => {
    const { base, t, userId, itemId } = await setup(false);
    const carmine = { ...original, name: "Joe's, Carmine St" };
    const broadway = { ...original, name: "Joe's, Broadway", lat: 38.75 };
    await base.run(async (ctx) => {
      await ctx.db.patch(itemId, {
        places: [original.name, carmine.name],
        placePins: [original, carmine],
      });
      const spaceId = await ctx.db.insert("spaces", { userId, name: "Lisbon" });
      await ctx.db.insert("spaceItems", {
        userId,
        spaceId,
        itemId,
        status: "saved",
        intents: [{ kind: "open_maps", label: "Joe's", value: broadway.name }],
      });
    });
    const data = await t.query(api.placeCorrections.getPlaces, { itemId });
    if (!data) throw new Error("Missing save");
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: without(data.places, carmine.name),
    });
    await storeCurrentPins(base, { itemId, found: [broadway] });
    const item = await base.run((ctx) => ctx.db.get(itemId));
    expect(item?.places).toEqual([original.name, broadway.name]);
    expect(item?.placePins?.map((pin) => pin.name)).toEqual([
      original.name,
      broadway.name,
    ]);
  });
  it("lets a lookup already running pin a place a map link still waits on", async () => {
    const { base, t, itemId } = await waitingOnLuso(false);
    const running = await base.query(internal.placePins.toLocate, { itemId });
    const data = await t.query(api.placeCorrections.getPlaces, { itemId });
    if (!running || !data) throw new Error("Missing save");
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: [],
    });
    await base.mutation(internal.placePins.storePins, {
      itemId,
      version: running.version,
      found: [luso],
    });
    const item = await base.run((ctx) => ctx.db.get(itemId));
    expect(item).toMatchObject({ places: [luso.name], cities: ["Lisbon"] });
    expect(item?.placePins?.map((pin) => pin.name)).toEqual([luso.name]);
  });
  it("looks again for a place a map link waits on when the removal moves the save's cities", async () => {
    const { base, t, itemId } = await waitingOnLuso(false);
    const ribeira = { name: "Ribeira", city: "Porto", lat: 41.14, lng: -8.61 };
    await base.run((ctx) =>
      ctx.db.patch(itemId, {
        places: [original.name, ribeira.name],
        placePins: [original, ribeira],
      }),
    );
    const data = await t.query(api.placeCorrections.getPlaces, { itemId });
    if (!data) throw new Error("Missing save");
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: without(data.places, original.name),
    });
    const jobs = await base.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    expect(jobs.map((job) => job.name)).toContain("placePins:locateItem");
  });
  it("keeps every place the list still names, even one sharing a removed place's venue", async () => {
    const { base, t, itemId, data } = await twoPlaces(false);
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: without(data.places, second.name),
    });
    const item = await base.run((ctx) => ctx.db.get(itemId));
    expect(item?.places).toEqual([original.name, label]);
    expect(item?.placePins).toEqual([{ ...original, cuisine: "burger" }]);
  });
  it("keeps places whose names have no letters apart from each other", async () => {
    const { base, t, itemId } = await setup(false);
    const pins = [
      { name: "🍕", city: "Lisbon", lat: 38.71, lng: -9.14 },
      { name: "☕", city: "Lisbon", lat: 38.72, lng: -9.15 },
    ];
    await base.run((ctx) =>
      ctx.db.patch(itemId, {
        places: pins.map((pin) => pin.name),
        placePins: [pins[0]],
        placeCuisines: [{ name: "☕", cuisine: "coffee" }],
      }),
    );
    const data = await t.query(api.placeCorrections.getPlaces, { itemId });
    if (!data) throw new Error("Missing save");
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: without(data.places, "🍕"),
    });
    const item = await base.run((ctx) => ctx.db.get(itemId));
    expect(item?.places).toEqual(["☕"]);
    expect(item?.placeCuisines).toEqual([{ name: "☕", cuisine: "coffee" }]);
  });
  it("drops a map link that names the removed place's city in a multi-city save", async () => {
    const { base, t, itemId } = await setup(false);
    const tigre = {
      name: "Tigre, Alfama",
      city: "Lisbon",
      lat: 38.71,
      lng: -9.13,
    };
    await base.run((ctx) =>
      ctx.db.patch(itemId, {
        cities: ["Lisbon", "Porto"],
        places: [original.name, tigre.name],
        placePins: [original, tigre],
        intents: [
          { kind: "open_maps", label: "Tigre", value: "Tigre, Alfama, Lisbon" },
          { kind: "open_maps", label: "Tigre", value: "Tigre, Alfama, Porto" },
        ],
      }),
    );
    const data = await t.query(api.placeCorrections.getPlaces, { itemId });
    if (!data) throw new Error("Missing save");
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: without(data.places, tigre.name),
    });
    const item = await base.run((ctx) => ctx.db.get(itemId));
    expect(item?.intents).toEqual([
      { kind: "open_maps", label: "Tigre", value: "Tigre, Alfama, Porto" },
    ]);
  });
  it("drops the removed city's map link when a namesake in another city stays", async () => {
    const { base, t, itemId } = await setup(false);
    const lisbon = {
      name: "Tigre, Alfama",
      city: "Lisbon",
      lat: 38.71,
      lng: -9.13,
    };
    const porto = {
      name: "Tigre, Alfama",
      city: "Porto",
      lat: 41.15,
      lng: -8.61,
    };
    await base.run((ctx) =>
      ctx.db.patch(itemId, {
        cities: ["Lisbon", "Porto"],
        places: [lisbon.name],
        placePins: [lisbon, porto],
        intents: [
          { kind: "open_maps", label: "Tigre", value: "Tigre, Alfama, Lisbon" },
          { kind: "open_maps", label: "Tigre", value: "Tigre, Alfama, Porto" },
          { kind: "open_maps", label: "Tigre", value: "Tigre, Alfama" },
        ],
      }),
    );
    const data = await t.query(api.placeCorrections.getPlaces, { itemId });
    if (!data) throw new Error("Missing save");
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: data.places.filter((place) => place.city !== "Lisbon"),
    });
    const item = await base.run((ctx) => ctx.db.get(itemId));
    expect(item?.intents?.map((intent) => intent.value)).toEqual([
      "Tigre, Alfama, Porto",
      "Tigre, Alfama",
    ]);
  });
  it("keeps only the chosen one of two pins told apart by Apple id", async () => {
    const { base, t, itemId } = await setup(false);
    const first = { ...original, appleId: "apple-1" };
    const second = { ...original, appleId: "apple-2" };
    await base.run((ctx) =>
      ctx.db.patch(itemId, {
        places: [original.name],
        placePins: [first, second],
      }),
    );
    const data = await t.query(api.placeCorrections.getPlaces, { itemId });
    if (!data) throw new Error("Missing save");
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: data.places.filter((place) => place.appleId === "apple-2"),
    });
    const item = await base.run((ctx) => ctx.db.get(itemId));
    expect(item?.placePins).toEqual([second]);
  });
  it("keeps a place hidden across the account when another place is removed", async () => {
    const { base, t, userId, itemId } = await twoPlaces(false);
    await base.run((ctx) =>
      ctx.db.insert("placeRemovals", {
        userId,
        name: original.name,
        city: original.city,
        lat: original.lat,
        lng: original.lng,
      }),
    );
    const data = await t.query(api.placeCorrections.getPlaces, { itemId });
    if (!data) throw new Error("Missing save");
    expect(data.places.map((place) => place.name)).not.toContain(original.name);
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: without(data.places, second.name, label),
    });
    const item = await base.run((ctx) => ctx.db.get(itemId));
    expect(item).toMatchObject({
      cities: ["Lisbon"],
      places: [original.name],
      placePins: [{ ...original, cuisine: "burger" }],
      placeCuisines: [{ name: original.name, cuisine: "burger" }],
      intents: [
        { kind: "open_maps", label: "Old", value: original.name },
        { kind: "copy", label: "Code", value: "SAVE10" },
      ],
    });
    const rows = await base.run((ctx) =>
      ctx.db.query("placeRemovals").collect(),
    );
    expect(rows).toHaveLength(1);
  });
  it("keeps the cuisine of a hidden namesake when the shown one is removed", async () => {
    const { base, t, userId, itemId } = await setup(false);
    const porto = { name: "Bakery", city: "Porto", lat: 41.15, lng: -8.61 };
    const lisbon = { name: "Bakery", city: "Lisbon", lat: 38.72, lng: -9.15 };
    await base.run(async (ctx) => {
      await ctx.db.patch(itemId, {
        cities: ["Lisbon", "Porto"],
        places: [original.name, "Bakery"],
        placePins: [original, lisbon, porto],
        placeCuisines: [{ name: "Bakery", cuisine: "bakery" }],
      });
      await ctx.db.insert("placeRemovals", { userId, ...porto });
    });
    const data = await t.query(api.placeCorrections.getPlaces, { itemId });
    if (!data) throw new Error("Missing save");
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: data.places.filter(
        (place) => place.city !== "Lisbon" || place.name !== "Bakery",
      ),
    });
    const item = await base.run((ctx) => ctx.db.get(itemId));
    expect(item?.placePins).toEqual([original, porto]);
    expect(item?.placeCuisines).toEqual([
      { name: "Bakery", cuisine: "bakery" },
    ]);
  });
  it("keeps a hidden label hidden when the last shown place is removed", async () => {
    const { base, t, userId, itemId } = await setup(false);
    await base.run(async (ctx) => {
      await ctx.db.patch(itemId, {
        places: [original.name, second.name],
        placePins: [second],
      });
      await ctx.db.insert("placeRemovals", { userId, ...original });
    });
    const data = await t.query(api.placeCorrections.getPlaces, { itemId });
    if (!data) throw new Error("Missing save");
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: without(data.places, second.name),
    });
    const item = await base.run((ctx) => ctx.db.get(itemId));
    expect(item).toMatchObject({ cities: ["Lisbon"], places: [original.name] });
    const after = await t.query(api.placeCorrections.getPlaces, { itemId });
    expect(after?.places).toEqual([]);
  });
  it("keeps a hidden map link hidden when the last shown place is removed", async () => {
    const { base, t, userId, itemId } = await setup(false);
    const tasca = {
      kind: "open_maps" as const,
      label: "Tasca",
      value: "Tasca Ze",
    };
    await base.run(async (ctx) => {
      await ctx.db.patch(itemId, {
        places: [second.name],
        placePins: [second],
        intents: [tasca],
      });
      await ctx.db.insert("placeRemovals", {
        userId,
        ...original,
        name: tasca.value,
      });
    });
    const data = await t.query(api.placeCorrections.getPlaces, { itemId });
    if (!data) throw new Error("Missing save");
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: without(data.places, second.name),
    });
    const item = await base.run((ctx) => ctx.db.get(itemId));
    expect(item).toMatchObject({ cities: ["Lisbon"], intents: [tasca] });
    const shown = await t.query(api.items.getItem, { id: itemId });
    expect(shown?.intents ?? []).not.toContainEqual(tasca);
  });
  it("keeps the save's city when the only place left is a hidden pin with no city", async () => {
    const { base, t, userId, itemId } = await setup(false);
    const { city: _city, ...cityless } = original;
    await base.run(async (ctx) => {
      await ctx.db.patch(itemId, {
        places: [original.name, second.name],
        placePins: [cityless, second],
      });
      await ctx.db.insert("placeRemovals", { userId, ...original });
    });
    const data = await t.query(api.placeCorrections.getPlaces, { itemId });
    if (!data) throw new Error("Missing save");
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: without(data.places, second.name),
    });
    const item = await base.run((ctx) => ctx.db.get(itemId));
    expect(item).toMatchObject({
      cities: ["Lisbon"],
      placePins: [cityless],
    });
  });
  it("drops the pin of a removed row that differs from a kept one only by category", async () => {
    const { base, t, itemId } = await setup(false);
    const cafe = { ...original, category: "cafe" };
    const bar = { ...original, category: "bar" };
    await base.run((ctx) =>
      ctx.db.patch(itemId, {
        places: [original.name],
        placePins: [cafe, bar],
      }),
    );
    const data = await t.query(api.placeCorrections.getPlaces, { itemId });
    if (!data) throw new Error("Missing save");
    await t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: data.version,
      places: data.places.filter((place) => place.category === "bar"),
    });
    const item = await base.run((ctx) => ctx.db.get(itemId));
    expect(item?.placePins).toEqual([bar]);
  });
  it("still needs Pro to add, replace or reorder", async () => {
    const { t, itemId, data } = await twoPlaces(false);
    for (const places of [
      [...data.places, { name: "Cafe", city: "Lisbon" }],
      [{ ...data.places[0], name: "Renamed" }, ...data.places.slice(1)],
      [...data.places].reverse(),
    ]) {
      await expect(
        t.mutation(api.placeCorrections.savePlaces, {
          itemId,
          version: data.version,
          places,
        }),
      ).rejects.toThrow(/pro_required/);
    }
  });
});
