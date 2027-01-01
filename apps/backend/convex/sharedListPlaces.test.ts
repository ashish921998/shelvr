// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { afterEach, describe, expect, it, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { stubAppleMapsEnv } from "./appleMaps.test.helpers";
import { MAX_LIST_PLACES } from "./model/sharedListLimits";
import { MAX_CITY_CHARS } from "./model/trip";
import {
  joiner,
  listWithOwner,
  near,
  seedSave,
} from "./sharedLists.test.helpers";
import {
  insertSave,
  newConvexTest,
  setTestConsent,
  signedInUser,
  type TestBackend,
} from "./test.setup";

async function placeRows(base: TestBackend, listId: Id<"sharedLists">) {
  return await base.run((ctx) =>
    ctx.db
      .query("sharedListPlaces")
      .withIndex("by_list_and_added", (q) => q.eq("listId", listId))
      .collect(),
  );
}

async function placeCount(base: TestBackend, listId: Id<"sharedLists">) {
  return await base.run(async (ctx) => (await ctx.db.get(listId))?.placeCount);
}

function later(ms = 1000) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + ms);
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("addSavePlaces", () => {
  it.each([true, false])(
    "shares duplicate copies of one point once (location supplied: %s)",
    async (precise) => {
      const { base, owner, listId } = await listWithOwner();
      const location = { ...near(10), appleId: "A" };
      const pin = { name: "Cafe Uno", ...location };
      const itemId = await seedSave(base, owner.userId, { pins: [pin, pin] });
      const args = {
        itemId,
        listId,
        name: pin.name,
        ...(precise && { location }),
      };
      expect(await owner.t.mutation(api.sharedLists.addSavePlaces, args)).toBe(
        1,
      );
      expect(await owner.t.mutation(api.sharedLists.addSavePlaces, args)).toBe(
        0,
      );
      expect(
        (await placeRows(base, listId)).filter((row) => row.itemId === itemId),
      ).toEqual([expect.objectContaining(pin)]);
    },
  );

  it("keeps the same name-only target when the editor removes a duplicate", async () => {
    const { base, owner, listId } = await listWithOwner();
    const pin = { name: "Cafe Uno", ...near(10) };
    const itemId = await seedSave(base, owner.userId, { pins: [pin, pin] });
    const edit = await owner.t.query(api.placeCorrections.getPlaces, {
      itemId,
    });
    if (!edit) throw new Error("Missing save");
    await owner.t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: edit.version,
      places: edit.places.slice(0, 1),
    });
    expect(
      await owner.t.mutation(api.sharedLists.addSavePlaces, {
        listId,
        itemId,
        name: pin.name,
        city: "Lisbon",
      }),
    ).toBe(1);
  });

  it("accepts coordinates from before the selected point gained an Apple ID", async () => {
    const { base, owner, listId } = await listWithOwner();
    const name = "Cafe Uno";
    const itemId = await seedSave(base, owner.userId, {
      pins: [
        { name, ...near(10), appleId: "A" },
        { name, ...near(11), appleId: "B" },
      ],
    });
    expect(
      await owner.t.mutation(api.sharedLists.addSavePlaces, {
        listId,
        itemId,
        name,
        location: near(11),
      }),
    ).toBe(1);
    expect(
      (await placeRows(base, listId)).find((row) => row.itemId === itemId),
    ).toMatchObject({ ...near(11), appleId: "B" });
  });

  it("shares the one point the map shows for two close pins with one name", async () => {
    const { base, owner, listId } = await listWithOwner();
    const name = "Cafe Uno";
    const itemId = await seedSave(base, owner.userId, {
      pins: [
        { name, ...near(10) },
        { name, ...near(11) },
      ],
    });
    const shown = (await owner.t.query(api.mapPlaces.listMapPlaces, {})).filter(
      (row) => row.itemId === itemId,
    );
    expect(shown).toHaveLength(1);
    expect(
      await owner.t.mutation(api.sharedLists.addSavePlaces, {
        listId,
        itemId,
        name,
      }),
    ).toBe(1);
    expect(
      (await placeRows(base, listId)).filter((row) => row.itemId === itemId),
    ).toMatchObject([{ lat: shown[0].lat, lng: shown[0].lng }]);
  });

  it.each([
    {
      case: "two spellings of one name",
      pins: [
        { name: "Cafe Uno", ...near(10) },
        { name: "Café Uno", ...near(12) },
        { name: "Café Uno", ...near(14) },
      ],
      picked: { name: "Café Uno", ...near(14) },
    },
    {
      case: "one venue under two names",
      pins: [
        { name: "Starbucks Reserve", ...near(10), appleId: "A" },
        { name: "Starbucks", ...near(10), appleId: "A" },
        { name: "Starbucks", ...near(50), appleId: "B" },
      ],
      picked: { name: "Starbucks", ...near(50), appleId: "B" },
    },
  ])(
    "shares the only place the map shows under a name: $case",
    async ({ pins, picked }) => {
      const { base, owner, listId } = await listWithOwner();
      const itemId = await seedSave(base, owner.userId, { pins });
      const shown = (
        await owner.t.query(api.mapPlaces.listMapPlaces, {})
      ).filter((row) => row.itemId === itemId && row.name === picked.name);
      expect(shown).toMatchObject([picked]);
      expect(
        await owner.t.mutation(api.sharedLists.addSavePlaces, {
          listId,
          itemId,
          name: picked.name,
        }),
      ).toBe(1);
      expect(
        (await placeRows(base, listId)).filter((row) => row.itemId === itemId),
      ).toMatchObject([picked]);
    },
  );

  it("shares the exact point shown when another save covers its close namesake", async () => {
    const { base, owner, listId } = await listWithOwner();
    const name = "Cafe Uno";
    const itemId = await seedSave(base, owner.userId, {
      pins: [
        { name, ...near(10) },
        { name, ...near(12), appleId: "B" },
      ],
    });
    await seedSave(base, owner.userId, {
      pins: [{ name, ...near(10), appleId: "A" }],
    });
    const shown = (await owner.t.query(api.mapPlaces.listMapPlaces, {})).filter(
      (row) => row.itemId === itemId,
    );
    expect(shown).toMatchObject([{ ...near(12), appleId: "B" }]);
    expect(
      await owner.t.mutation(api.sharedLists.addSavePlaces, {
        listId,
        itemId,
        name,
        location: { ...near(12), appleId: "B" },
      }),
    ).toBe(1);
    expect(
      (await placeRows(base, listId)).filter((row) => row.itemId === itemId),
    ).toMatchObject([{ ...near(12), appleId: "B" }]);
  });

  it("never gives one branch another branch's Apple ID", async () => {
    const { base, owner, listId } = await listWithOwner();
    const itemId = await seedSave(base, owner.userId, {
      pins: [
        { name: "Cafe Uno", ...near(10) },
        { name: "Café Uno", ...near(10), appleId: "A" },
        { name: "Cafe Uno", ...near(12), appleId: "B" },
      ],
    });
    expect(
      await owner.t.mutation(api.sharedLists.addSavePlaces, {
        listId,
        itemId,
        name: "Cafe Uno",
      }),
    ).toBe(0);
    expect(await placeCount(base, listId)).toBe(2);
  });

  it("needs an ID to disambiguate two different venues at the same point", async () => {
    const { base, owner, listId } = await listWithOwner();
    const name = "Cafe Uno";
    const location = near(10);
    const itemId = await seedSave(base, owner.userId, {
      pins: ["A", "B"].map((appleId) => ({ name, ...location, appleId })),
    });
    const args = { listId, itemId, name, location };
    expect(await owner.t.mutation(api.sharedLists.addSavePlaces, args)).toBe(0);
    expect(
      await owner.t.mutation(api.sharedLists.addSavePlaces, {
        ...args,
        location: { ...location, appleId: "B" },
      }),
    ).toBe(1);
    expect(
      (await placeRows(base, listId)).find((row) => row.itemId === itemId)
        ?.appleId,
    ).toBe("B");
  });

  it.each([true, false])(
    "shares only the chosen branch with another member (Apple IDs: %s)",
    async (identified) => {
      const { base, owner, token, listId } = await listWithOwner();
      const member = await joiner(base, token);
      const name = "Cafe Uno";
      const first = { ...near(10), ...(identified && { appleId: "A" }) };
      const second = { ...near(50), ...(identified && { appleId: "B" }) };
      const itemId = await seedSave(base, owner.userId, {
        pins: [
          { name, ...first },
          { name, ...second },
        ],
      });
      const args = { listId, itemId, city: "Lisbon", name };
      const shared = async () => {
        const list = await member.t.query(api.sharedLists.getSharedList, {
          listId,
        });
        return list?.places.filter((place) => place.name === name);
      };
      expect(await owner.t.mutation(api.sharedLists.addSavePlaces, args)).toBe(
        0,
      );
      expect(await shared()).toEqual([]);
      const choice = { ...args, location: second };
      expect(
        await owner.t.mutation(api.sharedLists.addSavePlaces, choice),
      ).toBe(1);
      expect(
        await owner.t.mutation(api.sharedLists.addSavePlaces, choice),
      ).toBe(0);
      expect(await shared()).toEqual([expect.objectContaining(second)]);
    },
  );

  it("shares the displayed point without copying an ID from a nearby older save", async () => {
    const { base, owner, listId } = await listWithOwner();
    const name = "Cafe Uno";
    await seedSave(base, owner.userId, {
      pins: [{ name, ...near(10), appleId: "older" }],
    });
    const itemId = await seedSave(base, owner.userId, {
      pins: [{ name, ...near(11) }],
    });
    const places = await owner.t.query(api.mapPlaces.listMapPlaces, {});
    const mapped = places.find((row) => row.itemId === itemId);
    expect(mapped).toMatchObject({ ...near(11), appleId: "older" });
    expect(
      await owner.t.mutation(api.sharedLists.addSavePlaces, {
        listId,
        itemId,
        name,
        city: "Lisbon",
        location: { ...near(11), appleId: mapped?.appleId },
      }),
    ).toBe(1);
    const row = (await placeRows(base, listId)).find(
      (row) => row.itemId === itemId,
    );
    expect(row).toMatchObject({ name, ...near(11) });
    expect(row).not.toHaveProperty("appleId");
  });

  it("never falls back to another location when the selection is stale", async () => {
    const { base, owner, listId } = await listWithOwner();
    const name = "Cafe Uno";
    const itemId = await seedSave(base, owner.userId, {
      pins: [{ name, ...near(10), appleId: "A" }],
    });
    for (const location of [
      { ...near(50), appleId: "A" },
      { ...near(10), appleId: "B" },
    ]) {
      expect(
        await owner.t.mutation(api.sharedLists.addSavePlaces, {
          listId,
          itemId,
          name,
          location,
        }),
      ).toBe(0);
    }
    expect(await placeCount(base, listId)).toBe(2);
  });

  it("shares the branch still on the map, and never the one its owner removed", async () => {
    const { base, owner, listId, token } = await listWithOwner();
    const member = await joiner(base, token);
    const name = "Cafe Uno";
    const itemId = await seedSave(base, owner.userId, {
      pins: [
        { name, ...near(10) },
        { name, ...near(50) },
      ],
    });
    await base.run((ctx) =>
      ctx.db.insert("placeRemovals", {
        userId: owner.userId,
        city: "lisbon",
        name,
        ...near(50),
      }),
    );
    const args = { listId, itemId, city: "Lisbon", name };
    expect(
      await owner.t.mutation(api.sharedLists.addSavePlaces, {
        ...args,
        location: near(50),
      }),
    ).toBe(0);
    expect(await owner.t.mutation(api.sharedLists.addSavePlaces, args)).toBe(0);
    expect(
      await owner.t.mutation(api.sharedLists.addSavePlaces, {
        listId,
        itemId,
        name,
      }),
    ).toBe(0);
    const shared = async () => {
      const list = await member.t.query(api.sharedLists.getSharedList, {
        listId,
      });
      return list?.places.filter((place) => place.name === name);
    };
    expect(await shared()).toEqual([]);
    expect(await placeCount(base, listId)).toBe(2);
    expect(
      await owner.t.mutation(api.sharedLists.addSavePlaces, {
        ...args,
        location: near(10),
      }),
    ).toBe(1);
    expect(await shared()).toMatchObject([{ name, ...near(10) }]);
    expect(await placeRows(base, listId)).toContainEqual(
      expect.objectContaining({ name, ...near(10) }),
    );
  });

  it("still shares an unambiguous name after another place is hidden", async () => {
    const { base, owner, listId } = await listWithOwner();
    const itemId = await seedSave(base, owner.userId, {
      pins: [
        { name: "Museum", ...near(10) },
        { name: "Cafe Uno", ...near(50) },
      ],
    });
    await base.run((ctx) =>
      ctx.db.insert("placeRemovals", {
        userId: owner.userId,
        name: "Cafe Uno",
        city: "lisbon",
        ...near(50),
      }),
    );
    expect(
      await owner.t.mutation(api.sharedLists.addSavePlaces, {
        listId,
        itemId,
        name: "Museum",
        city: "Lisbon",
      }),
    ).toBe(1);
    expect(
      (await placeRows(base, listId)).filter(
        (place) => place.itemId === itemId,
      ),
    ).toMatchObject([{ name: "Museum", ...near(10) }]);
  });

  it("blocks a hidden branch even when a newer save changed which pin the map displayed", async () => {
    const { base, owner, listId, token } = await listWithOwner();
    const member = await joiner(base, token);
    const name = "Cafe Uno";
    const itemId = await seedSave(base, owner.userId, {
      pins: [
        { name, ...near(10) },
        { name, ...near(12) },
      ],
    });
    await seedSave(base, owner.userId, { pins: [{ name, ...near(8) }] });
    const map = await owner.t.query(api.mapPlaces.listMapPlaces, {});
    expect(map.filter((row) => row.itemId === itemId)).toMatchObject([
      near(12),
    ]);
    await base.run((ctx) =>
      ctx.db.insert("placeRemovals", {
        userId: owner.userId,
        city: "lisbon",
        name,
        ...near(14),
      }),
    );
    expect(
      await owner.t.mutation(api.sharedLists.addSavePlaces, {
        listId,
        itemId,
        name,
        city: "Lisbon",
      }),
    ).toBe(0);
    const list = await member.t.query(api.sharedLists.getSharedList, {
      listId,
    });
    expect(list?.places.map((p) => p.name)).not.toContain(name);
  });

  const cafe = { name: "Cafe Uno", city: "Lisbon", ...near(10) };
  const adjacent = { ...cafe, ...near(11) };
  const distant = { ...cafe, ...near(50) };
  const venue = { ...cafe, appleId: "A" };
  const repeat = { ...adjacent, appleId: "A" };

  it.each([
    {
      scenario: "the owner removes a displaced copy of the same Apple venue",
      before: [venue, repeat],
      edits: [[venue]],
      count: 1,
    },
    {
      scenario:
        "the owner removes the displayed point of a repeated Apple venue",
      before: [venue, repeat],
      edits: [[repeat]],
      count: 0,
    },
    {
      scenario: "the removed point has a different Apple ID",
      before: [venue, { ...adjacent, appleId: "B" }],
      edits: [[venue]],
      count: 0,
    },
    {
      scenario: "the other branch moves into the removed branch's city",
      before: [cafe, { ...distant, city: "Oeiras" }],
      edits: [[distant]],
      count: 0,
    },
    {
      scenario: "a name is reused after a separate deletion",
      before: [cafe],
      edits: [[], [distant]],
      count: 0,
    },
    {
      scenario: "reordering two branches changes the map marker",
      before: [cafe, adjacent],
      edits: [[adjacent, cafe]],
      count: 0,
    },
    {
      scenario: "the owner removes only a different place",
      before: [cafe, adjacent, { ...distant, name: "Bakery" }],
      edits: [[cafe, adjacent]],
      count: 1,
    },
  ])(
    "checks the earlier selection when $scenario",
    async ({ before, edits, count }) => {
      const { base, owner, listId, token } = await listWithOwner();
      const member = await joiner(base, token);
      const itemId = await seedSave(base, owner.userId, {
        cities: [...new Set(before.map((p) => p.city))],
        pins: before,
      });
      const delayed = { listId, itemId, name: "Cafe Uno", city: "Lisbon" };
      for (const places of edits) {
        const edit = await owner.t.query(api.placeCorrections.getPlaces, {
          itemId,
        });
        if (!edit) throw new Error("Missing save");
        await owner.t.mutation(api.placeCorrections.savePlaces, {
          itemId,
          version: edit.version,
          places,
        });
      }
      expect(
        await owner.t.mutation(api.sharedLists.addSavePlaces, delayed),
      ).toBe(count);
      const list = await member.t.query(api.sharedLists.getSharedList, {
        listId,
      });
      expect(
        list?.places.filter((p) => p.name === delayed.name).map((p) => p.lat),
      ).toEqual(count ? [near(10).lat] : []);
    },
  );

  it.each([
    { distance: 50, removeBoth: false },
    { distance: 50, removeBoth: true },
    { distance: 11, removeBoth: false },
  ])(
    "never substitutes a surviving namesake after an edit ($distance, remove both first: $removeBoth)",
    async ({ distance, removeBoth }) => {
      const { base, owner, listId, token } = await listWithOwner();
      const member = await joiner(base, token);
      const name = "Cafe Uno";
      const first = { name, city: "Lisbon", ...near(10) };
      const other = { name: "Bakery", city: "Lisbon", ...near(20) };
      const itemId = await seedSave(base, owner.userId, {
        pins: [{ name, ...near(distance) }, first],
      });
      const delayed = { listId, itemId, name, city: "lisbon" };
      const changes = removeBoth
        ? [[], [first, other]]
        : [[first], [first, other]];
      for (const places of changes) {
        const edit = await owner.t.query(api.placeCorrections.getPlaces, {
          itemId,
        });
        if (!edit) throw new Error("Missing save");
        await owner.t.mutation(api.placeCorrections.savePlaces, {
          itemId,
          version: edit.version,
          places,
        });
      }
      const add = api.sharedLists.addSavePlaces;
      expect(await owner.t.mutation(add, delayed)).toBe(0);
      expect(await owner.t.mutation(add, { listId, itemId, name })).toBe(0);
      const list = await member.t.query(api.sharedLists.getSharedList, {
        listId,
      });
      expect(list?.places.map((place) => place.name)).not.toContain(name);
      expect(
        await owner.t.mutation(add, { ...delayed, name: other.name }),
      ).toBe(1);
      expect(
        await owner.t.mutation(add, { ...delayed, location: near(10) }),
      ).toBe(1);
      expect(
        await owner.t.query(api.items.getItem, { id: itemId }),
      ).not.toBeNull();
    },
  );

  it("keeps an unambiguous city shareable when a namesake in another city is removed", async () => {
    const { base, owner, listId } = await listWithOwner();
    const name = "Cafe Uno";
    const itemId = await seedSave(base, owner.userId, {
      cities: ["Porto", "Lisbon"],
      pins: [
        { name, city: "Porto", lat: 41.15, lng: -8.61 },
        { name, city: "Lisbon", ...near(10) },
      ],
    });
    const edit = await owner.t.query(api.placeCorrections.getPlaces, {
      itemId,
    });
    if (!edit) throw new Error("Missing save");
    await owner.t.mutation(api.placeCorrections.savePlaces, {
      itemId,
      version: edit.version,
      places: edit.places.filter((p) => p.city === "Lisbon"),
    });
    const args = { listId, itemId, name };
    expect(await owner.t.mutation(api.sharedLists.addSavePlaces, args)).toBe(0);
    expect(
      await owner.t.mutation(api.sharedLists.addSavePlaces, {
        ...args,
        city: "Lisbon",
      }),
    ).toBe(1);
  });

  it("lets an app that sends only a name and city share one of two cities' branches", async () => {
    const { base, owner, listId } = await listWithOwner();
    const name = "Cafe Uno";
    const itemId = await seedSave(base, owner.userId, {
      cities: ["Lisbon", "Porto"],
      pins: [
        { name, city: "Lisbon", ...near(10) },
        { name, city: "Porto", lat: 41.15, lng: -8.61 },
      ],
    });
    const args = { listId, itemId, name };
    expect(await owner.t.mutation(api.sharedLists.addSavePlaces, args)).toBe(0);
    expect(
      await owner.t.mutation(api.sharedLists.addSavePlaces, {
        ...args,
        city: "lisbon",
      }),
    ).toBe(1);
    expect(await placeRows(base, listId)).not.toContainEqual(
      expect.objectContaining({ city: "Porto" }),
    );
  });

  it("lets an app that sends only a name share places the owner corrected or added", async () => {
    const { base, owner, listId } = await listWithOwner();
    const name = "Cafe Uno";
    const itemId = await seedSave(base, owner.userId, {
      pins: [{ name, ...near(10), appleId: "wrong" }],
    });
    const corrected = { name, city: "Lisbon", ...near(50), appleId: "right" };
    const added = { name: "Bakery", city: "Lisbon", ...near(40) };
    for (const places of [[corrected], [corrected, added]]) {
      const edit = await owner.t.query(api.placeCorrections.getPlaces, {
        itemId,
      });
      if (!edit) throw new Error("Missing save");
      await owner.t.mutation(api.placeCorrections.savePlaces, {
        itemId,
        version: edit.version,
        places,
      });
    }
    for (const place of [corrected, added]) {
      expect(
        await owner.t.mutation(api.sharedLists.addSavePlaces, {
          listId,
          itemId,
          name: place.name,
          city: "Lisbon",
        }),
      ).toBe(1);
      expect(await placeRows(base, listId)).toContainEqual(
        expect.objectContaining(place),
      );
    }
  });

  it("adds only the named place when given one", async () => {
    const { base, owner, listId } = await listWithOwner();
    const itemId = await seedSave(base, owner.userId, {
      pins: [
        { name: "Cervejaria Ramiro", ...near(10) },
        { name: "Taberna da Rua", ...near(14) },
      ],
    });
    const added = await owner.t.mutation(api.sharedLists.addSavePlaces, {
      listId,
      itemId,
      name: "Taberna da Rua",
    });
    expect(added).toBe(1);
    const names = (await placeRows(base, listId)).map((row) => row.name);
    expect(names).toContain("Taberna da Rua");
    expect(names).not.toContain("Cervejaria Ramiro");
  });

  it("adds a mapped place with no city of its own under the city the map gives it", async () => {
    const { base, owner, listId } = await listWithOwner();
    const itemId = await base.run((ctx) =>
      insertSave(ctx, {
        userId: owner.userId,
        type: "link",
        status: "ready",
        title: "A reel",
        tags: [],
        cities: ["Lisbon"],
        placePins: [{ name: "Taberna da Rua", ...near(14) }],
        searchText: "A reel",
      }),
    );
    const mapped = await owner.t.query(api.mapPlaces.listMapPlaces, {});
    const place = mapped.find((row) => row.itemId === itemId);
    expect(place?.city).toBe("Lisbon");
    const added = await owner.t.mutation(api.sharedLists.addSavePlaces, {
      listId,
      itemId,
      name: place?.name,
      city: place?.city,
    });
    expect(added).toBe(1);
    expect(await placeRows(base, listId)).toContainEqual(
      expect.objectContaining({ name: "Taberna da Rua", city: "Lisbon" }),
    );
  });

  it("leaves out a place the person removed from the save", async () => {
    const { base, owner, listId } = await listWithOwner();
    const itemId = await seedSave(base, owner.userId, {
      title: "Ana's picks",
      pins: [
        { name: "Cervejaria Ramiro", ...near(10) },
        { name: "Taberna da Rua", ...near(14) },
      ],
    });
    await base.run((ctx) =>
      ctx.db.insert("placeRemovals", {
        userId: owner.userId,
        name: "Cervejaria Ramiro",
        city: "lisbon",
        ...near(10),
      }),
    );
    const added = await owner.t.mutation(api.sharedLists.addSavePlaces, {
      listId,
      itemId,
    });
    expect(added).toBe(1);
    const names = (await placeRows(base, listId)).map((row) => row.name);
    expect(names).toContain("Taberna da Rua");
    expect(names).not.toContain("Cervejaria Ramiro");
  });

  it("copies a member's own save into the list, skipping places already on it", async () => {
    const { base, owner, token, listId } = await listWithOwner();
    const bo = await joiner(base, token, { pro: true });
    const itemId = await seedSave(base, bo.userId, {
      title: "Bo's picks",
      pins: [
        { name: "Manteigaria", ...near(2), appleId: "A-mant" },
        { name: "Cervejaria Ramiro", ...near(10), category: "Restaurant" },
      ],
      tags: ["seafood", "date night"],
    });
    later();
    const added = await bo.t.mutation(api.sharedLists.addSavePlaces, {
      listId,
      itemId,
    });
    expect(added).toBe(1);
    expect(await placeCount(base, listId)).toBe(3);
    const rows = await placeRows(base, listId);
    const ramiro = rows.find((row) => row.name === "Cervejaria Ramiro");
    expect(ramiro).toMatchObject({
      addedBy: bo.userId,
      itemId,
      city: "Lisbon",
    });
    expect(ramiro?.tags).toBeUndefined();
    expect(JSON.stringify(rows)).not.toContain("Bo's picks");
    const seenByOwner = await owner.t.query(
      api.sharedLists.listSharedLists,
      {},
    );
    expect(seenByOwner[0]?.newCount).toBe(1);
  });

  it("keeps a save's tags only when the save names one place", async () => {
    const { base, token, listId } = await listWithOwner();
    const bo = await joiner(base, token);
    const solo = await seedSave(base, bo.userId, {
      pins: [{ name: "Solo Roasters", ...near(6) }],
      tags: ["coffee"],
    });
    await bo.t.mutation(api.sharedLists.addSavePlaces, {
      listId,
      itemId: solo,
    });
    const rows = await placeRows(base, listId);
    expect(rows.find((row) => row.name === "Solo Roasters")?.tags).toEqual([
      "coffee",
    ]);
  });

  it("keeps to the chosen city and refuses another person's save", async () => {
    const { base, owner, token, listId } = await listWithOwner();
    const bo = await joiner(base, token);
    const porto = await seedSave(base, owner.userId, {
      cities: ["Porto", "Lisbon"],
      pins: [
        { name: "Majestic", lat: 41.1467, lng: -8.6075, city: "Porto" },
        { name: "Ramiro", ...near(10), city: "Lisbon" },
      ],
    });
    expect(
      await owner.t.mutation(api.sharedLists.addSavePlaces, {
        listId,
        itemId: porto,
        city: "Lisbon",
      }),
    ).toBe(1);
    expect(
      (await placeRows(base, listId)).map((row) => row.name),
    ).not.toContain("Majestic");
    await expect(
      bo.t.mutation(api.sharedLists.addSavePlaces, { listId, itemId: porto }),
    ).rejects.toThrow(/Save not found/);
    const stranger = await signedInUser(base, { pro: true });
    await expect(
      stranger.t.mutation(api.sharedLists.addSavePlaces, {
        listId,
        itemId: porto,
      }),
    ).rejects.toThrow(/List not found/);
  });

  it("skips a pin with no city of its own on a save that names several", async () => {
    const { base, owner, listId } = await listWithOwner();
    const itemId = await seedSave(base, owner.userId, {
      cities: ["Porto", "Lisbon"],
      pins: [
        { name: "Somewhere", ...near(12) },
        { name: "Ramiro", ...near(10), city: "Lisbon" },
      ],
    });
    expect(
      await owner.t.mutation(api.sharedLists.addSavePlaces, { listId, itemId }),
    ).toBe(1);
    const names = (await placeRows(base, listId)).map((row) => row.name);
    expect(names).toContain("Ramiro");
    expect(names).not.toContain("Somewhere");
  });
});

describe("addSharedListPlace", () => {
  it("is refused once neither the owner nor the caller has Pro", async () => {
    const { base, owner, token, listId } = await listWithOwner();
    const bo = await joiner(base, token);
    await base.run(async (ctx) => {
      const sub = await ctx.db
        .query("subscriptions")
        .withIndex("by_user", (q) => q.eq("userId", owner.userId))
        .unique();
      if (sub) await ctx.db.delete(sub._id);
    });
    await expect(
      bo.t.mutation(api.sharedLists.addSharedListPlace, {
        listId,
        place: { name: "Ramen House", lat: 38.7, lng: -9.1, city: "Lisbon" },
      }),
    ).rejects.toThrow(/Pro required/);
  });

  it("stores a tidied search result once, for any member", async () => {
    const { base, token, listId } = await listWithOwner();
    const bo = await joiner(base, token);
    const place = {
      name: "  Pastéis   de Belém ",
      lat: 38.6975,
      lng: -9.2033,
      appleId: "A-belem",
      category: "Bakery",
      area: "Belém",
      city: "Lisbon",
    };
    const first = await bo.t.mutation(api.sharedLists.addSharedListPlace, {
      listId,
      place,
    });
    const again = await bo.t.mutation(api.sharedLists.addSharedListPlace, {
      listId,
      place: { ...place, name: "Pasteis de Belem" },
    });
    expect(again).toBe(first);
    expect(await placeCount(base, listId)).toBe(3);
    const row = await base.run((ctx) => ctx.db.get(first));
    expect(row).toMatchObject({
      name: "Pastéis de Belém",
      appleId: "A-belem",
      category: "Bakery",
      city: "Lisbon",
      addedBy: bo.userId,
    });
    expect(row).not.toHaveProperty("area");
    expect(row).not.toHaveProperty("itemId");
  });

  it("answers the place already there, even on a full list", async () => {
    const { base, owner, token, listId } = await listWithOwner();
    const bo = await joiner(base, token);
    await base.run(async (ctx) => {
      for (let n = 2; n < MAX_LIST_PLACES; n++) {
        await ctx.db.insert("sharedListPlaces", {
          listId,
          addedBy: owner.userId,
          name: `Spot ${n}`,
          lat: 38 + n * 0.01,
          lng: -9,
          city: "Lisbon",
          addedAt: n,
        });
      }
      await ctx.db.patch(listId, { placeCount: MAX_LIST_PLACES });
    });
    const manteigaria = (await placeRows(base, listId)).find(
      (row) => row.appleId === "A-mant",
    );
    expect(
      await bo.t.mutation(api.sharedLists.addSharedListPlace, {
        listId,
        place: {
          name: "Manteigaria Chiado",
          ...near(3),
          appleId: "A-mant",
          city: "Lisbon",
        },
      }),
    ).toBe(manteigaria?._id);
    expect(await placeRows(base, listId)).toHaveLength(MAX_LIST_PLACES);
    expect(await placeCount(base, listId)).toBe(MAX_LIST_PLACES);
  });

  it("counts the rows already there when it adds one", async () => {
    const { base, token, listId } = await listWithOwner();
    const bo = await joiner(base, token);
    await base.run((ctx) => ctx.db.patch(listId, { placeCount: 7 }));
    const id = await bo.t.mutation(api.sharedLists.addSharedListPlace, {
      listId,
      place: { name: "Prado", ...near(14), city: "Lisbon" },
    });
    expect((await placeRows(base, listId)).map((row) => row._id)).toContain(id);
    expect(await placeCount(base, listId)).toBe(3);
  });

  it("needs a city and caps its length, for a free member too", async () => {
    const { base, token, listId } = await listWithOwner();
    const bo = await joiner(base, token);
    await expect(
      bo.t.mutation(api.sharedLists.addSharedListPlace, {
        listId,
        place: { name: "Nowhere", ...near(30), city: "   " },
      }),
    ).rejects.toThrow(/City required/);
    const id = await bo.t.mutation(api.sharedLists.addSharedListPlace, {
      listId,
      place: { name: "Longtown", ...near(31), city: "x".repeat(500) },
    });
    const row = await base.run((ctx) => ctx.db.get(id));
    expect(row?.city).toBe("x".repeat(MAX_CITY_CHARS));
  });

  it("refuses a bad point, a full list, and a stranger", async () => {
    const { base, owner, listId } = await listWithOwner();
    await expect(
      owner.t.mutation(api.sharedLists.addSharedListPlace, {
        listId,
        place: { name: "Nowhere", lat: 91, lng: 0, city: "Lisbon" },
      }),
    ).rejects.toThrow(/Place required/);
    await base.run(async (ctx) => {
      for (let n = 2; n < MAX_LIST_PLACES; n++) {
        await ctx.db.insert("sharedListPlaces", {
          listId,
          addedBy: owner.userId,
          name: `Spot ${n}`,
          lat: 38 + n * 0.01,
          lng: -9,
          city: "Lisbon",
          addedAt: n,
        });
      }
    });
    await expect(
      owner.t.mutation(api.sharedLists.addSharedListPlace, {
        listId,
        place: { name: "One more", ...near(50), city: "Lisbon" },
      }),
    ).rejects.toThrow(/full/);
    const stranger = await signedInUser(base, { pro: false });
    await expect(
      stranger.t.mutation(api.sharedLists.addSharedListPlace, {
        listId,
        place: { name: "Mine", ...near(60), city: "Lisbon" },
      }),
    ).rejects.toThrow(/List not found/);
  });
});

describe("a place on the list", () => {
  it("can be marked visited and removed by any member, and by no one else", async () => {
    const { base, owner, token, listId } = await listWithOwner();
    const bo = await joiner(base, token);
    const list = await owner.t.query(api.sharedLists.getSharedList, { listId });
    const [place] = list?.places ?? [];
    await bo.t.mutation(api.sharedLists.setSharedListPlaceWent, {
      placeId: place._id,
      went: true,
    });
    const seen = await owner.t.query(api.sharedLists.getSharedList, { listId });
    expect(seen?.places.find((p) => p._id === place._id)?.visitedAt).toEqual(
      expect.any(Number),
    );
    await bo.t.mutation(api.sharedLists.setSharedListPlaceWent, {
      placeId: place._id,
      went: false,
    });
    expect(
      (await base.run((ctx) => ctx.db.get(place._id)))?.visitedAt,
    ).toBeUndefined();
    const stranger = await signedInUser(base, { pro: true });
    await expect(
      stranger.t.mutation(api.sharedLists.removeSharedListPlace, {
        placeId: place._id,
      }),
    ).rejects.toThrow(/List not found/);
    await bo.t.mutation(api.sharedLists.removeSharedListPlace, {
      placeId: place._id,
    });
    expect(await placeCount(base, listId)).toBe(1);
    expect(await base.run((ctx) => ctx.db.get(place._id))).toBeNull();
  });

  it("stops being new once the member has looked", async () => {
    const { base, owner, token, listId } = await listWithOwner();
    const bo = await joiner(base, token);
    await bo.t.mutation(api.sharedLists.markSharedListSeen, { listId });
    const lists = await bo.t.query(api.sharedLists.listSharedLists, {});
    expect(lists[0]?.newCount).toBe(0);
    const list = await bo.t.query(api.sharedLists.getSharedList, { listId });
    expect(list?.places.every((place) => !place.isNew)).toBe(true);
    later();
    await owner.t.mutation(api.sharedLists.addSharedListPlace, {
      listId,
      place: { name: "Ramiro", ...near(10), city: "Lisbon" },
    });
    const after = await bo.t.query(api.sharedLists.listSharedLists, {});
    expect(after[0]?.newCount).toBe(1);
    const owners = await owner.t.query(api.sharedLists.listSharedLists, {});
    expect(owners[0]?.newCount).toBe(0);
  });
});

describe("the count of new places", () => {
  type Member = { t: ReturnType<TestBackend["withIdentity"]> };

  async function addPlace(
    member: Member,
    listId: Id<"sharedLists">,
    name: string,
    steps: number,
  ) {
    await member.t.mutation(api.sharedLists.addSharedListPlace, {
      listId,
      place: { name, ...near(steps), city: "Lisbon" },
    });
  }

  async function newCount(member: Member) {
    const [summary] = await member.t.query(api.sharedLists.listSharedLists, {});
    return summary?.newCount;
  }

  it("counts what others added and leaves out the viewer's own", async () => {
    const { base, owner, token, listId } = await listWithOwner();
    const bo = await joiner(base, token);
    const cy = await joiner(base, token, { name: "Cy Reis" });
    later();
    await addPlace(bo, listId, "Cervejaria Ramiro", 10);
    await addPlace(cy, listId, "Taberna da Rua", 12);
    await addPlace(cy, listId, "Prado", 14);
    await addPlace(owner, listId, "Ana's corner", 16);

    await addPlace(bo, listId, "Bo's corner", 18);

    expect(await newCount(owner)).toBe(4);
    expect(await newCount(bo)).toBe(3);
  });

  it("orders a member's lists by new places, ties in join order, and tells no names", async () => {
    const { base, owner, token, listId } = await listWithOwner();
    await base.run(async (ctx) => {
      const gone = await ctx.db.insert("sharedLists", {
        ownerId: owner.userId,
        name: "Gone",
        cities: ["Faro"],
        inviteToken: "gone",
        placeCount: 0,
        createdAt: 1,
      });
      await ctx.db.insert("sharedListMembers", {
        listId: gone,
        userId: owner.userId,
        joinedAt: 1,
        seenAt: 1,
      });
      await ctx.db.delete(gone);
    });
    const porto = await owner.t.mutation(api.sharedLists.createSharedList, {
      name: "Porto",
      cities: ["Porto"],
    });
    const braga = await owner.t.mutation(api.sharedLists.createSharedList, {
      name: "Braga",
      cities: ["Braga"],
    });
    const bo = await joiner(base, token);
    await bo.t.mutation(api.sharedLists.joinSharedList, {
      token: porto.inviteToken,
    });
    await bo.t.mutation(api.sharedLists.joinSharedList, {
      token: braga.inviteToken,
    });
    const cy = await joiner(base, porto.inviteToken, { name: "Cy Reis" });
    const nameless = await joiner(base, braga.inviteToken, { name: "" });
    later();
    await addPlace(bo, listId, "Cervejaria Ramiro", 10);
    await addPlace(cy, porto.listId, "Taberna da Rua", 12);
    await addPlace(nameless, braga.listId, "Prado", 14);
    await addPlace(bo, braga.listId, "Ramiro Braga", 16);

    expect(await owner.t.query(api.sharedLists.listSharedLists, {})).toEqual([
      {
        _id: braga.listId,
        name: "Braga",
        placeCount: 2,
        cities: ["Braga"],
        newCount: 2,
      },
      {
        _id: listId,
        name: "Lisbon weekend",
        placeCount: 3,
        cities: ["Lisbon"],
        newCount: 1,
      },
      {
        _id: porto.listId,
        name: "Porto",
        placeCount: 1,
        cities: ["Porto"],
        newCount: 1,
      },
    ]);
    const boLists = await bo.t.query(api.sharedLists.listSharedLists, {});
    expect(boLists.map((list) => [list.name, list.newCount])).toEqual([
      ["Porto", 1],
      ["Braga", 1],
      ["Lisbon weekend", 0],
    ]);
  });

  it("still counts places from a past member and a member with no name", async () => {
    const { base, owner, token, listId } = await listWithOwner();
    const bo = await joiner(base, token);
    const cy = await joiner(base, token, { name: "Cy Reis" });
    const nameless = await joiner(base, token, { name: "" });
    later();
    await addPlace(cy, listId, "Prado", 14);
    await addPlace(bo, listId, "Cervejaria Ramiro", 10);
    await addPlace(nameless, listId, "Taberna da Rua", 12);
    await bo.t.mutation(api.sharedLists.leaveSharedList, { listId });

    expect(await newCount(owner)).toBe(3);
  });

  it("returns to zero once the member has looked", async () => {
    const { base, owner, token, listId } = await listWithOwner();
    const bo = await joiner(base, token);
    later();
    await addPlace(bo, listId, "Cervejaria Ramiro", 10);
    expect(await newCount(owner)).toBe(1);

    later();
    await owner.t.mutation(api.sharedLists.markSharedListSeen, { listId });
    expect(await newCount(owner)).toBe(0);
  });
});

const PORTO = { latitude: 41.1579, longitude: -8.6291 };
const LISBON_CENTRE = { latitude: 38.7, longitude: -9.1 };
const FARAWAY = { lat: 37.1234, lng: -7.6543 };

function fakeApple() {
  return vi.fn(async (input: string) => {
    const url = new URL(input);
    if (url.pathname === "/v1/token") {
      return Response.json({ accessToken: "maps", expiresInSeconds: 1800 });
    }
    const q = url.searchParams.get("q") ?? "";
    if (url.pathname === "/v1/geocode") {
      const coordinate = /porto/i.test(q) ? PORTO : LISBON_CENTRE;
      return Response.json({ results: [{ name: q, coordinate }] });
    }
    return Response.json({
      results: [
        {
          name: `${q} house`,
          id: "A-house",
          poiCategory: "Restaurant",
          structuredAddress: { locality: "Lisbon" },
          coordinate: { latitude: 38.72, longitude: -9.14 },
        },
        {
          name: `${q} in Porto`,
          id: "A-porto",
          poiCategory: "Restaurant",
          structuredAddress: { locality: "Porto" },
          coordinate: { latitude: 41.1579, longitude: -8.6291 },
        },
      ],
    });
  });
}

function appleUrls(fetchMock: ReturnType<typeof fakeApple>): URL[] {
  return fetchMock.mock.calls.map(([input]) => new URL(String(input)));
}

function searchLocation(fetchMock: ReturnType<typeof fakeApple>) {
  return appleUrls(fetchMock)
    .find((url) => url.pathname === "/v1/search")
    ?.searchParams.get("searchLocation");
}

function geocodes(fetchMock: ReturnType<typeof fakeApple>) {
  return appleUrls(fetchMock)
    .filter((url) => url.pathname === "/v1/geocode")
    .map((url) => url.searchParams.get("q"));
}

describe("searchListPlaces", () => {
  it("searches near the chosen city for a covered free member", async () => {
    await stubAppleMapsEnv();
    const fetchMock = fakeApple();
    vi.stubGlobal("fetch", fetchMock);
    const { base, token, listId } = await listWithOwner();
    const bo = await joiner(base, token);
    const result = await bo.t.action(api.tripPlanner.searchListPlaces, {
      listId,
      city: " Lisbon ",
      query: "  ramen ",
    });
    expect(result.available).toBe(true);
    expect(result.places.map((place) => place.name)).toEqual(["ramen house"]);
    expect(geocodes(fetchMock)).toEqual(["Lisbon"]);
    const searched = appleUrls(fetchMock).find(
      (url) => url.pathname === "/v1/search",
    );
    expect(searched?.searchParams.get("q")).toBe("ramen");
    expect(searchLocation(fetchMock)).toMatch(/^38\.7,/);
  });

  it("works on a list with no places yet", async () => {
    await stubAppleMapsEnv();
    const fetchMock = fakeApple();
    vi.stubGlobal("fetch", fetchMock);
    const base = newConvexTest();
    const owner = await signedInUser(base, { pro: true });
    const { listId } = await owner.t.mutation(
      api.sharedLists.createSharedList,
      { name: "Ours", cities: ["Lisbon"] },
    );
    const result = await owner.t.action(api.tripPlanner.searchListPlaces, {
      listId,
      city: "Lisbon",
      query: "ramen",
    });
    expect(result.places.map((place) => place.name)).toEqual(["ramen house"]);
  });

  it("searches the city asked for, not the middle of a two-city list", async () => {
    await stubAppleMapsEnv();
    const fetchMock = fakeApple();
    vi.stubGlobal("fetch", fetchMock);
    const { owner, listId } = await listWithOwner();
    await owner.t.mutation(api.sharedLists.addSharedListPlace, {
      listId,
      place: {
        name: "Majestic",
        lat: PORTO.latitude,
        lng: PORTO.longitude,
        city: "Porto",
      },
    });
    const result = await owner.t.action(api.tripPlanner.searchListPlaces, {
      listId,
      city: "Porto",
      query: "ramen",
    });
    expect(geocodes(fetchMock)).toEqual(["Porto"]);
    expect(searchLocation(fetchMock)).toMatch(/^41\.1579,/);
    expect(result.places.map((place) => place.name)).toEqual([
      "ramen in Porto",
    ]);
  });

  it("answers nothing for a short query and refuses a stranger", async () => {
    const { base, owner, listId } = await listWithOwner();
    expect(
      await owner.t.action(api.tripPlanner.searchListPlaces, {
        listId,
        city: "Lisbon",
        query: "r",
      }),
    ).toEqual({ available: true, places: [] });
    const stranger = await signedInUser(base, { pro: true });
    await expect(
      stranger.t.action(api.tripPlanner.searchListPlaces, {
        listId,
        city: "Lisbon",
        query: "ramen",
      }),
    ).rejects.toThrow(/List not found/);
    await expect(
      owner.t.action(api.tripPlanner.searchListPlaces, {
        listId,
        city: "   ",
        query: "ramen",
      }),
    ).rejects.toThrow(/City required/);
  });

  it("only searches the list's own cities", async () => {
    const { owner, listId } = await listWithOwner();
    await expect(
      owner.t.action(api.tripPlanner.searchListPlaces, {
        listId,
        city: "Tokyo",
        query: "ramen",
      }),
    ).rejects.toThrow(/City not on this list/);
  });

  it("is refused once neither the owner nor the caller has Pro", async () => {
    const { base, owner, token, listId } = await listWithOwner();
    const bo = await joiner(base, token);
    await base.run(async (ctx) => {
      const sub = await ctx.db
        .query("subscriptions")
        .withIndex("by_user", (q) => q.eq("userId", owner.userId))
        .unique();
      if (sub) await ctx.db.delete(sub._id);
    });
    await expect(
      bo.t.action(api.tripPlanner.searchListPlaces, {
        listId,
        city: "Lisbon",
        query: "ramen",
      }),
    ).rejects.toThrow(/Pro required/);
  });

  it("never sends Apple a declined contributor's point", async () => {
    await stubAppleMapsEnv();
    const fetchMock = fakeApple();
    vi.stubGlobal("fetch", fetchMock);
    const { base, owner, token, listId } = await listWithOwner();
    const bo = await joiner(base, token);
    await base.run((ctx) => setTestConsent(ctx, bo.userId, "declined"));
    await bo.t.mutation(api.sharedLists.addSharedListPlace, {
      listId,
      place: { name: "Hidden", ...FARAWAY, city: "Lisbon" },
    });
    const result = await owner.t.action(api.tripPlanner.searchListPlaces, {
      listId,
      city: "Lisbon",
      query: "ramen",
    });
    expect(result.available).toBe(true);
    expect(fetchMock).toHaveBeenCalled();
    const sent = appleUrls(fetchMock).map(String).join(" ");
    expect(sent).not.toContain(String(FARAWAY.lat));
    expect(sent).not.toContain(String(FARAWAY.lng));
    expect(sent).not.toContain("Hidden");
  });

  it("makes no Apple call when the caller has declined AI", async () => {
    await stubAppleMapsEnv();
    const fetchMock = fakeApple();
    vi.stubGlobal("fetch", fetchMock);
    const { base, token, listId } = await listWithOwner();
    const bo = await joiner(base, token);
    await base.run((ctx) => setTestConsent(ctx, bo.userId, "declined"));
    const result = await bo.t.action(api.tripPlanner.searchListPlaces, {
      listId,
      city: "Lisbon",
      query: "ramen",
    });
    expect(result).toEqual({ available: false, places: [] });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("searchTripPlaces on a trip made from a list", () => {
  it("sends Apple only the city and the query, never the trip's stops", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const { owner, listId } = await listWithOwner();
    const { tripId } = await owner.t.action(api.tripPlanner.createTripPlan, {
      city: "Lisbon",
      days: 1,
      pace: "easy",
      interests: [],
      listId,
    });
    await stubAppleMapsEnv();
    const fetchMock = fakeApple();
    vi.stubGlobal("fetch", fetchMock);
    expect(tripId).not.toBeNull();
    await owner.t.action(api.tripPlanner.searchTripPlaces, {
      tripId: tripId!,
      query: "ramen",
    });
    expect(geocodes(fetchMock)).toEqual(["Lisbon"]);
    expect(searchLocation(fetchMock)).toMatch(/^38\.7,/);
  });
});
