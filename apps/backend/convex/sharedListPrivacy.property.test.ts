// @vitest-environment edge-runtime
import { isRateLimitError } from "@convex-dev/rate-limiter";
import * as fc from "fast-check";
import { expect, it } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { saveErrorCode } from "./model/saveErrors";
import { LISBON } from "./sharedLists.test.helpers";
import {
  insertSave,
  newConvexTest,
  signedInUser,
  type TestBackend,
} from "./test.setup";

const USERS = 4;
const SAVES_PER_USER = 2;
const PINS = Array.from({ length: 6 }, (_, i) => ({
  name: `Place ${i}`,
  lat: LISBON.lat + i * 0.001,
  lng: LISBON.lng,
  city: "Lisbon",
}));
const SECRET = /SECRET-/;

type User = number;
type Op =
  | { kind: "join"; user: User }
  | { kind: "leave"; user: User }
  | { kind: "remove"; user: User }
  | { kind: "addSave"; user: User; save: number }
  | { kind: "removeSave"; user: User; save: number }
  | { kind: "addPlace"; user: User; pin: number }
  | { kind: "went"; user: User; pin: number; went: boolean }
  | { kind: "consent"; user: User; declined: boolean }
  | { kind: "claim"; user: User };

const user = fc.integer({ min: 0, max: USERS - 1 });
const pin = fc.integer({ min: 0, max: PINS.length - 1 });
const save = fc.integer({ min: 0, max: SAVES_PER_USER - 1 });

const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.record({ kind: fc.constant("join" as const), user }),
  fc.record({ kind: fc.constant("leave" as const), user }),
  fc.record({ kind: fc.constant("remove" as const), user }),
  fc.record({ kind: fc.constant("addSave" as const), user, save }),
  fc.record({ kind: fc.constant("removeSave" as const), user, save }),
  fc.record({ kind: fc.constant("addPlace" as const), user, pin }),
  fc.record({
    kind: fc.constant("went" as const),
    user,
    pin,
    went: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant("consent" as const),
    user,
    declined: fc.boolean(),
  }),
  fc.record({ kind: fc.constant("claim" as const), user }),
);

const worldArb = fc.record({
  declined: fc.array(
    fc.integer({ min: 0, max: 3 }).map((n) => n === 0),
    { minLength: USERS, maxLength: USERS },
  ),
  pro: fc.array(fc.boolean(), { minLength: USERS, maxLength: USERS }),
  saves: fc.array(
    fc.array(fc.uniqueArray(pin, { minLength: 1, maxLength: 3 }), {
      minLength: SAVES_PER_USER,
      maxLength: SAVES_PER_USER,
    }),
    { minLength: USERS, maxLength: USERS },
  ),
  ops: fc.array(opArb, { minLength: 8, maxLength: 20 }),
});
type World = typeof worldArb extends fc.Arbitrary<infer T> ? T : never;

const reached = new Set<string>();

type Person = Awaited<ReturnType<typeof signedInUser>> & {
  pro: boolean;
  saves: Id<"items">[];
};

type Model = { members: Set<User>; joins: number[]; plans: number[] };

const BUCKET_CAPACITY = 8;

const proRequired = (error: unknown) => saveErrorCode(error) === "pro_required";

function covered(
  people: Person[],
  ownerId: Id<"users"> | undefined,
  u: User,
): boolean {
  return people[u].pro || people.some((p) => p.userId === ownerId && p.pro);
}

async function setConsent(
  base: TestBackend,
  userId: Id<"users">,
  declined: boolean,
) {
  await base.run(async (ctx) => {
    const row = await ctx.db
      .query("aiConsents")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    const status = declined ? ("declined" as const) : ("granted" as const);
    if (row === null) {
      await ctx.db.insert("aiConsents", {
        userId,
        status,
        version: 1,
        updatedAt: Date.now(),
      });
    } else {
      await ctx.db.patch(row._id, { status });
    }
  });
}

async function setUp(base: TestBackend, world: World): Promise<Person[]> {
  const people: Person[] = [];
  for (let u = 0; u < USERS; u++) {
    const pro = u === 0 || world.pro[u];
    const person = await signedInUser(base, { pro });
    await base.run((ctx) => ctx.db.patch(person.userId, { name: `User${u}` }));
    const saves: Id<"items">[] = [];
    for (let s = 0; s < SAVES_PER_USER; s++) {
      const pins = world.saves[u][s].map((i) => PINS[i]);
      const secret = `SECRET-u${u}-s${s}`;
      saves.push(
        await base.run((ctx) =>
          insertSave(ctx, {
            userId: person.userId,
            type: "link",
            status: "ready",
            title: `${secret} title`,
            description: `${secret} description`,
            content: `${secret} content`,
            note: `${secret} note`,
            searchText: `${secret} text`,
            cities: ["Lisbon"],
            places: pins.map((p) => p.name),
            placePins: pins,
            url: `https://www.tiktok.com/@${secret}/video/${s}`,
            siteName: `${secret} site`,
            author: `${secret} author`,
            heroImageUrl: `https://example.com/${secret}.jpg`,
            tags: ["food"],
          }),
        ),
      );
    }
    await setConsent(base, person.userId, world.declined[u]);
    people.push({ ...person, pro, saves });
  }
  return people;
}

async function listState(base: TestBackend, listId: Id<"sharedLists">) {
  return await base.run(async (ctx) => ({
    list: await ctx.db.get(listId),
    members: await ctx.db
      .query("sharedListMembers")
      .withIndex("by_list_and_user", (q) => q.eq("listId", listId))
      .collect(),
    places: await ctx.db
      .query("sharedListPlaces")
      .withIndex("by_list_and_added", (q) => q.eq("listId", listId))
      .collect(),
    consents: await ctx.db.query("aiConsents").collect(),
  }));
}

async function apply(
  base: TestBackend,
  people: Person[],
  listId: Id<"sharedLists">,
  model: Model,
  op: Op,
): Promise<void> {
  const me = people[op.user];
  const member = model.members.has(op.user);
  const { list, places } = await listState(base, listId);
  const placeId = (i: number) =>
    places.find((row) => row.name === PINS[i].name)?._id;
  const canAdd = member && covered(people, list?.ownerId, op.user);
  const expectAdd = async (add: () => Promise<unknown>) => {
    if (!member) await expect(add()).rejects.toThrow("List not found");
    else if (!canAdd) await expect(add()).rejects.toSatisfy(proRequired);
    else await add();
  };
  const expectEdit = async (edit: () => Promise<unknown>) => {
    if (member) await edit();
    else await expect(edit()).rejects.toThrow("List not found");
  };
  switch (op.kind) {
    case "join": {
      if (list === null) return;
      const join = () =>
        me.t.mutation(api.sharedLists.joinSharedList, {
          token: list.inviteToken,
        });
      if (!member && model.joins[op.user] >= BUCKET_CAPACITY) {
        await expect(join()).rejects.toSatisfy(isRateLimitError);
        return;
      }
      expect(await join()).toBe(listId);
      if (!member) model.joins[op.user]++;
      model.members.add(op.user);
      return;
    }
    case "leave":
      await me.t.mutation(api.sharedLists.leaveSharedList, { listId });
      model.members.delete(op.user);
      return;
    case "remove": {
      const owner = people.find((p) => p.userId === list?.ownerId);
      if (owner === undefined) return;
      const remove = () =>
        owner.t.mutation(api.sharedLists.removeSharedListMember, {
          listId,
          memberId: me.userId,
        });
      if (owner === me) {
        await expect(remove()).rejects.toThrow("Leave the list instead");
        return;
      }
      await remove();
      model.members.delete(op.user);
      return;
    }
    case "addSave":
      await expectAdd(() =>
        me.t.mutation(api.sharedLists.addSavePlaces, {
          listId,
          itemId: me.saves[op.save],
        }),
      );
      return;
    case "removeSave":
      await expectEdit(() =>
        me.t.mutation(api.sharedLists.removeSavePlaces, {
          listId,
          itemId: me.saves[op.save],
        }),
      );
      return;
    case "addPlace":
      await expectAdd(() =>
        me.t.mutation(api.sharedLists.addSharedListPlace, {
          listId,
          place: PINS[op.pin],
        }),
      );
      return;
    case "went": {
      const id = placeId(op.pin);
      if (id === undefined) return;
      await expectEdit(() =>
        me.t.mutation(api.sharedLists.setSharedListPlaceWent, {
          placeId: id,
          went: op.went,
        }),
      );
      return;
    }
    case "consent":
      await setConsent(base, me.userId, op.declined);
      return;
    case "claim":
      await checkClaim(base, people, listId, model, op.user);
      return;
  }
}

async function checkClaim(
  base: TestBackend,
  people: Person[],
  listId: Id<"sharedLists">,
  model: Model,
  u: User,
): Promise<void> {
  const me = people[u];
  const expected = model.members;
  const claimPlan = () =>
    me.t.mutation(internal.datePlanData.claimDatePlanInternal, {
      city: "Lisbon",
      listId,
    });
  if (!expected.has(u)) {
    await expect(claimPlan()).rejects.toThrow("List not found");
    return;
  }
  const { list } = await listState(base, listId);
  if (!covered(people, list?.ownerId, u)) {
    await expect(claimPlan()).rejects.toSatisfy(proRequired);
    return;
  }
  if (model.plans[u] >= BUCKET_CAPACITY) {
    await expect(claimPlan()).rejects.toSatisfy(isRateLimitError);
    return;
  }
  const claim = await claimPlan();
  model.plans[u]++;
  if (claim.from !== "list") throw new Error("expected a list claim");
  expect(JSON.stringify(claim)).not.toMatch(SECRET);
  for (const place of claim.places) {
    if (place.itemId !== undefined) expect(me.saves).toContain(place.itemId);
  }
  const { places, consents } = await listState(base, listId);
  const rowOf = (place: { name: string; lat: number; lng: number }) =>
    places.find(
      (r) =>
        r.name === place.name && r.lat === place.lat && r.lng === place.lng,
    );
  const adders = claim.places.flatMap((place) => rowOf(place)?.addedBy ?? []);
  const indexOf = (id: Id<"users">) => people.findIndex((p) => p.userId === id);
  if (adders.some((id) => !expected.has(indexOf(id)))) {
    reached.add("claim with a former member's place");
  }
  if (!claim.aiAllowed) {
    if (adders.some((id) => id !== me.userId)) reached.add("AI refused");
    return;
  }
  if (adders.some((id) => id !== me.userId)) reached.add("AI allowed");
  const allows = (id: Id<"users">) =>
    consents.find((row) => row.userId === id)?.status !== "declined";
  expect(allows(me.userId)).toBe(true);
  for (const place of claim.places) {
    const row = rowOf(place);
    expect(row).toBeDefined();
    if (row !== undefined) expect(allows(row.addedBy)).toBe(true);
  }
}

async function checkReads(
  base: TestBackend,
  people: Person[],
  listId: Id<"sharedLists">,
  expected: Set<User>,
): Promise<void> {
  const { list, members, places } = await listState(base, listId);
  expect(
    members.map((m) => people.findIndex((p) => p.userId === m.userId)).sort(),
  ).toEqual([...expected].sort());
  expect(list === null).toBe(expected.size === 0);
  if (list !== null) {
    const owner = people.findIndex((p) => p.userId === list.ownerId);
    expect(expected.has(owner)).toBe(true);
  }
  expect(JSON.stringify(places)).not.toMatch(SECRET);
  if (list !== null) {
    const preview = await base.query(api.sharedLists.invitePreview, {
      token: list.inviteToken,
    });
    expect(JSON.stringify(preview)).not.toMatch(SECRET);
  }
  for (const [u, person] of people.entries()) {
    const member = expected.has(u);
    const detail = await person.t.query(api.sharedLists.getSharedList, {
      listId,
    });
    const summaries = await person.t.query(api.sharedLists.listSharedLists, {});
    const starts = await person.t.query(api.sharedLists.listDateStarts, {
      listId,
      city: "Lisbon",
    });
    expect(JSON.stringify([detail, summaries, starts])).not.toMatch(SECRET);
    if (!member) {
      expect(detail).toBeNull();
      expect(starts).toEqual([]);
      expect(summaries.map((s) => s._id)).not.toContain(listId);
      continue;
    }
    if (detail === null) throw new Error("a member lost read access");
    expect(summaries.map((s) => s._id)).toContain(listId);
    for (const place of detail.places) {
      const row = places.find((r) => r._id === place._id);
      if (row?.itemId !== undefined && row.addedBy !== person.userId) {
        reached.add("another member's save-backed place");
      }
      if (place.itemId === undefined) continue;
      expect(place.addedByYou).toBe(true);
      expect(person.saves).toContain(place.itemId);
    }
  }
}

it("keeps save text, save ids and declined members' places private through any sequence of list changes", async () => {
  await fc.assert(
    fc.asyncProperty(worldArb, async (world) => {
      const base = newConvexTest();
      const people = await setUp(base, world);
      const { listId } = await people[0].t.mutation(
        api.sharedLists.createSharedList,
        { name: "Ours", cities: ["Lisbon"] },
      );
      const { inviteToken: token } = await base.run(
        async (ctx) => (await ctx.db.get(listId))!,
      );
      const model: Model = {
        members: new Set<User>([0]),
        joins: Array<number>(USERS).fill(0),
        plans: Array<number>(USERS).fill(0),
      };
      for (const [u, person] of people.entries()) {
        if (u === 0) continue;
        await person.t.mutation(api.sharedLists.joinSharedList, { token });
        model.members.add(u);
        model.joins[u]++;
      }
      await checkReads(base, people, listId, model.members);
      for (const op of world.ops) {
        await apply(base, people, listId, model, op);
        await checkReads(base, people, listId, model.members);
      }
      for (let u = 0; u < USERS; u++) {
        await checkClaim(base, people, listId, model, u);
      }
    }),
    { numRuns: 40 },
  );
  expect([...reached].sort()).toEqual([
    "AI allowed",
    "AI refused",
    "another member's save-backed place",
    "claim with a former member's place",
  ]);
}, 180_000);
