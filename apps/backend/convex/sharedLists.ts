import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { aiAllowed } from "./aiConsent";
import { readyPlaceSavesNewestFirst } from "./items";
import {
  authedMutation,
  authedQuery,
  liveOwner,
  requireUserId,
  senderFirstName,
} from "./model/auth";
import {
  unscopedVisitNames,
  userVisits,
  visitMatcher,
} from "./model/placeVisits";
import { dateStartValidator } from "./model/datePlan";
import { userRemovals, visibleSave } from "./model/placeRemovals";
import { stampListPlace } from "./placeVisits";
import { rateLimiter } from "./model/rateLimiter";
import {
  departMember,
  forgetWent,
  foundPlace,
  freshAdders,
  freshPlaces,
  inviteToken,
  invitePreviewValidator,
  isNewPlace,
  listCities,
  listCovered,
  listMembers,
  listPlaces,
  LIST_DRAIN_BATCH,
  LIST_TRIPS_SHOWN,
  MAX_LIST_MEMBERS,
  MAX_LISTS_PER_USER,
  memberOf,
  previewNames,
  savePlaces,
  sharedListDetailValidator,
  sharedListSummaryValidator,
  sharedPlaceInputValidator,
  tidyListName,
  uniqueCities,
  type ListPlanClaim,
  type NewListPlace,
} from "./model/sharedLists";
import { MAX_LIST_CITIES, MAX_LIST_PLACES } from "./model/sharedListLimits";
import { MAX_ITEM_PLACES } from "./model/itemFields";
import { sameTripPlace } from "./model/placeIdentity";
import { saveError } from "./model/saveErrors";
import { cityKey, MAX_CITY_CHARS } from "./model/trip";
import { tidyText, tripSummary } from "./model/tripPlace";
import {
  hasProEntitlement,
  hasProEntitlementStatus,
  requireProEntitlement,
} from "./subscriptions";

async function memberList(
  ctx: QueryCtx,
  listId: Id<"sharedLists">,
  userId: Id<"users">,
): Promise<{
  list: Doc<"sharedLists">;
  membership: Doc<"sharedListMembers">;
} | null> {
  const list = await ctx.db.get(listId);
  if (list === null) return null;
  const membership = await memberOf(ctx, listId, userId);
  return membership === null ? null : { list, membership };
}

async function requireMember(
  ctx: QueryCtx,
  listId: Id<"sharedLists">,
  userId: Id<"users">,
): Promise<{ list: Doc<"sharedLists">; membership: Doc<"sharedListMembers"> }> {
  const found = await memberList(ctx, listId, userId);
  if (found === null) throw new Error("List not found");
  return found;
}

async function liveList(
  ctx: QueryCtx,
  token: string,
): Promise<Doc<"sharedLists"> | null> {
  if (token === "") return null;
  const list = await ctx.db
    .query("sharedLists")
    .withIndex("by_invite_token", (q) => q.eq("inviteToken", token))
    .unique();
  if (list === null) return null;
  return (await liveOwner(ctx, list.ownerId)) === null ? null : list;
}

async function insertListPlaces(
  ctx: MutationCtx,
  listId: Id<"sharedLists">,
  userId: Id<"users">,
  places: NewListPlace[],
  now: number,
  known?: Doc<"sharedListPlaces">[],
): Promise<Id<"sharedListPlaces">[]> {
  const existing = known ?? (await listPlaces(ctx, listId));
  const kept: NewListPlace[] = [];
  for (const place of places) {
    if (existing.some((row) => sameTripPlace(row, place))) continue;
    if (kept.some((row) => sameTripPlace(row, place))) continue;
    if (existing.length + kept.length >= MAX_LIST_PLACES) break;
    kept.push(place);
  }
  const ids: Id<"sharedListPlaces">[] = [];
  for (const place of kept) {
    ids.push(
      await ctx.db.insert("sharedListPlaces", {
        ...place,
        listId,
        addedBy: userId,
        addedAt: now,
      }),
    );
  }
  if (ids.length > 0) {
    await ctx.db.patch(listId, { placeCount: existing.length + ids.length });
  }
  return ids;
}

async function requireListRoom(
  ctx: QueryCtx,
  userId: Id<"users">,
): Promise<void> {
  const memberships = await ctx.db
    .query("sharedListMembers")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(MAX_LISTS_PER_USER);
  if (memberships.length >= MAX_LISTS_PER_USER) {
    throw new Error("Too many lists");
  }
}

export const createSharedList = authedMutation({
  args: { name: v.string(), cities: v.array(v.string()) },
  returns: v.object({ listId: v.id("sharedLists"), inviteToken: v.string() }),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    await requireProEntitlement(ctx, userId);
    const name = tidyListName(args.name);
    const cities = uniqueCities(
      args.cities.flatMap((city) => tidyText(city, MAX_CITY_CHARS) ?? []),
    ).slice(0, MAX_LIST_CITIES);
    if (cities.length === 0) throw new Error("City required");
    await requireListRoom(ctx, userId);
    await rateLimiter.limit(ctx, "sharedListCreate", {
      key: userId,
      throws: true,
    });
    const now = Date.now();
    const token = inviteToken();
    const listId = await ctx.db.insert("sharedLists", {
      ownerId: userId,
      name,
      cities,
      inviteToken: token,
      placeCount: 0,
      createdAt: now,
    });
    await ctx.db.insert("sharedListMembers", {
      listId,
      userId,
      joinedAt: now,
      seenAt: now,
    });
    const places: NewListPlace[] = [];
    const saves = await readyPlaceSavesNewestFirst(ctx, userId);
    for (const city of cities) {
      const wanted = cityKey(city);
      for (const item of saves) {
        if ((item.cities ?? []).some((c) => cityKey(c) === wanted)) {
          places.push(...savePlaces(item, city));
        }
      }
    }
    await insertListPlaces(ctx, listId, userId, places, now);
    return { listId, inviteToken: token };
  },
});

type FirstNameOf = (userId: Id<"users">) => Promise<string | undefined>;

function firstNames(ctx: QueryCtx): FirstNameOf {
  const known = new Map<Id<"users">, Promise<string | undefined>>();
  return (userId) => {
    let name = known.get(userId);
    if (name === undefined) {
      name = senderFirstName(ctx, userId);
      known.set(userId, name);
    }
    return name;
  };
}

async function memberNames(
  members: Doc<"sharedListMembers">[],
  nameOf: FirstNameOf,
): Promise<Map<Id<"users">, string | undefined>> {
  return new Map(
    await Promise.all(
      members.map(
        async (member) => [member.userId, await nameOf(member.userId)] as const,
      ),
    ),
  );
}

async function listSummary(
  ctx: QueryCtx,
  userId: Id<"users">,
  membership: Doc<"sharedListMembers">,
  nameOf: FirstNameOf,
) {
  const list = await ctx.db.get(membership.listId);
  if (list === null) return null;
  const [members, fresh] = await Promise.all([
    listMembers(ctx, list._id),
    freshPlaces(ctx, membership),
  ]);
  const names = await memberNames(members, nameOf);
  return {
    _id: list._id,
    name: list.name,
    placeCount: list.placeCount,
    cities: list.cities,
    newCount: fresh.length,
    newFrom: freshAdders(fresh, names),
    isOwner: list.ownerId === userId,
    members: members.map((member) => {
      const firstName = names.get(member.userId);
      return {
        ...(firstName !== undefined ? { firstName } : {}),
        isYou: member.userId === userId,
      };
    }),
  };
}

export const listSharedLists = authedQuery({
  args: {},
  returns: v.array(sharedListSummaryValidator),
  handler: async (ctx) => {
    const { userId } = ctx;
    const memberships = await ctx.db
      .query("sharedListMembers")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(MAX_LISTS_PER_USER);
    const nameOf = firstNames(ctx);
    const lists = await Promise.all(
      memberships.map((membership) =>
        listSummary(ctx, userId, membership, nameOf),
      ),
    );
    return lists
      .filter((list) => list !== null)
      .sort((a, b) => b.newCount - a.newCount);
  },
});

function wentByOf(
  place: Doc<"sharedListPlaces">,
  members: Doc<"sharedListMembers">[],
  names: Map<Id<"users">, string | undefined>,
  userId: Id<"users">,
) {
  const current = new Set(members.map((member) => member.userId));
  const went = (place.went ?? [])
    .filter((entry) => current.has(entry.userId))
    .sort(
      (a, b) =>
        Number(b.userId === userId) - Number(a.userId === userId) ||
        a.at - b.at,
    );
  if (went.length === 0) return {};
  return {
    wentBy: went.map((entry) => {
      const firstName = names.get(entry.userId);
      return {
        ...(firstName !== undefined ? { firstName } : {}),
        isYou: entry.userId === userId,
      };
    }),
  };
}

function wentWith(
  place: Doc<"sharedListPlaces">,
  userId: Id<"users">,
  went: boolean,
): Doc<"sharedListPlaces">["went"] {
  const others = (place.went ?? []).filter((entry) => entry.userId !== userId);
  return went ? [...others, { userId, at: Date.now() }] : others;
}

export const getSharedList = authedQuery({
  args: { listId: v.id("sharedLists") },
  returns: v.union(v.null(), sharedListDetailValidator),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const found = await memberList(ctx, args.listId, userId);
    if (found === null) return null;
    const { list, membership } = found;
    const members = await listMembers(ctx, list._id);
    const names = await memberNames(members, firstNames(ctx));
    const places = await listPlaces(ctx, list._id);
    const trips = await ctx.db
      .query("tripPlans")
      .withIndex("by_user_and_list", (q) =>
        q.eq("userId", userId).eq("listId", list._id),
      )
      .order("desc")
      .take(LIST_TRIPS_SHOWN);
    return {
      _id: list._id,
      name: list.name,
      inviteToken: list.inviteToken,
      isOwner: list.ownerId === userId,
      covered: await listCovered(ctx, list, userId, (id) =>
        hasProEntitlementStatus(ctx, id),
      ),
      placeCount: list.placeCount,
      cities: listCities(list, places),
      members: members.map((member) => {
        const firstName = names.get(member.userId);
        return {
          userId: member.userId,
          ...(firstName !== undefined ? { firstName } : {}),
          isYou: member.userId === userId,
          isOwner: member.userId === list.ownerId,
          joinedAt: member.joinedAt,
        };
      }),
      places: await Promise.all(
        places.map(async (place) => {
          const addedByName = names.get(place.addedBy);
          const itemId = await ownSaveId(ctx, place, userId);
          return {
            _id: place._id,
            name: place.name,
            lat: place.lat,
            lng: place.lng,
            city: place.city,
            ...(place.appleId !== undefined ? { appleId: place.appleId } : {}),
            ...(place.category !== undefined
              ? { category: place.category }
              : {}),
            ...(itemId !== undefined ? { itemId } : {}),
            addedByYou: place.addedBy === userId,
            ...(addedByName !== undefined ? { addedByName } : {}),
            ...(names.has(place.addedBy) ? {} : { addedByPastMember: true }),
            addedAt: place.addedAt,
            isNew: isNewPlace(place, membership),
            ...(place.visitedAt !== undefined
              ? { visitedAt: place.visitedAt }
              : {}),
            ...wentByOf(place, members, names, userId),
          };
        }),
      ),
      newFrom: freshAdders(
        places.filter((place) => isNewPlace(place, membership)),
        names,
      ),
      trips: trips.map(tripSummary),
    };
  },
});

async function invitePreviewOf(ctx: QueryCtx, token: string) {
  const list = await liveList(ctx, token);
  if (list === null) return null;
  const places = await listPlaces(ctx, list._id);
  const inviterName = await senderFirstName(ctx, list.ownerId);
  return {
    ...(inviterName !== undefined ? { inviterName } : {}),
    name: list.name,
    placeCount: list.placeCount,
    cities: listCities(list, places),
    placeNames: previewNames(places),
  };
}

export const invitePreview = query({
  args: { token: v.string() },
  returns: v.union(v.null(), invitePreviewValidator),
  handler: async (ctx, args) => await invitePreviewOf(ctx, args.token),
});

export const getPublicInvite = internalQuery({
  args: { token: v.string() },
  returns: v.union(v.null(), invitePreviewValidator),
  handler: async (ctx, args) => await invitePreviewOf(ctx, args.token),
});

export const joinSharedList = authedMutation({
  args: { token: v.string() },
  returns: v.union(v.null(), v.id("sharedLists")),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const list = await liveList(ctx, args.token);
    if (list === null) return null;
    if ((await memberOf(ctx, list._id, userId)) !== null) return list._id;
    await rateLimiter.limit(ctx, "sharedListJoin", {
      key: userId,
      throws: true,
    });
    await requireListRoom(ctx, userId);
    const members = await listMembers(ctx, list._id);
    if (members.length >= MAX_LIST_MEMBERS) throw new Error("List is full");
    const now = Date.now();
    await ctx.db.insert("sharedListMembers", {
      listId: list._id,
      userId,
      joinedAt: now,
      seenAt: now,
    });
    return list._id;
  },
});

export const leaveSharedList = authedMutation({
  args: { listId: v.id("sharedLists") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const found = await memberList(ctx, args.listId, userId);
    if (found === null) return null;
    await departMember(ctx, found.list, userId);
    return null;
  },
});

export async function deleteSharedListsBatch(
  ctx: MutationCtx,
  userId: Id<"users">,
): Promise<boolean> {
  const places = await ctx.db
    .query("sharedListPlaces")
    .withIndex("by_added_by", (q) => q.eq("addedBy", userId))
    .take(LIST_DRAIN_BATCH);
  const removed = new Map<Id<"sharedLists">, number>();
  for (const place of places) {
    await ctx.db.delete(place._id);
    removed.set(place.listId, (removed.get(place.listId) ?? 0) + 1);
  }
  for (const [listId, count] of removed) {
    const list = await ctx.db.get(listId);
    if (list !== null) {
      await ctx.db.patch(listId, {
        placeCount: Math.max(0, list.placeCount - count),
      });
    }
  }
  if (places.length === LIST_DRAIN_BATCH) return false;
  const memberships = await ctx.db
    .query("sharedListMembers")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(2);
  const [membership] = memberships;
  if (membership === undefined) return true;
  const list = await ctx.db.get(membership.listId);
  if (list === null) await ctx.db.delete(membership._id);
  else await departMember(ctx, list, userId);
  return memberships.length === 1;
}

export const removeSharedListMember = authedMutation({
  args: { listId: v.id("sharedLists"), memberId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const { list } = await requireMember(ctx, args.listId, userId);
    if (list.ownerId !== userId) throw new Error("Only the owner can remove");
    if (args.memberId === userId) throw new Error("Leave the list instead");
    const membership = await memberOf(ctx, list._id, args.memberId);
    if (membership !== null) await ctx.db.delete(membership._id);
    await forgetWent(ctx, list._id, args.memberId);
    await ctx.db.patch(list._id, { inviteToken: inviteToken() });
    return null;
  },
});

async function requireEditableList(
  ctx: MutationCtx,
  listId: Id<"sharedLists">,
  userId: Id<"users">,
): Promise<Doc<"sharedLists">> {
  const { list } = await requireMember(ctx, listId, userId);
  await rateLimiter.limit(ctx, "sharedListEdit", { key: userId, throws: true });
  return list;
}

async function requireAddableList(
  ctx: MutationCtx,
  listId: Id<"sharedLists">,
  userId: Id<"users">,
): Promise<Doc<"sharedLists">> {
  const list = await requireCoveredList(ctx, listId, userId);
  await rateLimiter.limit(ctx, "sharedListEdit", { key: userId, throws: true });
  return list;
}

async function memberPlace(
  ctx: MutationCtx,
  placeId: Id<"sharedListPlaces">,
  userId: Id<"users">,
): Promise<{ list: Doc<"sharedLists">; place: Doc<"sharedListPlaces"> }> {
  const place = await ctx.db.get(placeId);
  if (place === null) throw new Error("Place not found");
  const list = await requireEditableList(ctx, place.listId, userId);
  return { list, place };
}

async function removePlaces(
  ctx: MutationCtx,
  list: Doc<"sharedLists">,
  places: Doc<"sharedListPlaces">[],
): Promise<number> {
  for (const place of places) {
    await ctx.db.delete(place._id);
  }
  if (places.length > 0) {
    await ctx.db.patch(list._id, {
      placeCount: Math.max(0, list.placeCount - places.length),
    });
  }
  return places.length;
}

export const addSavePlaces = authedMutation({
  args: {
    listId: v.id("sharedLists"),
    itemId: v.id("items"),
    city: v.optional(v.string()),
    name: v.optional(v.string()),
  },
  returns: v.number(),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const list = await requireAddableList(ctx, args.listId, userId);
    const item = await ctx.db.get(args.itemId);
    if (item === null || item.userId !== userId || item.status !== "ready") {
      throw new Error("Save not found");
    }
    const city = tidyText(args.city, MAX_CITY_CHARS);
    const inserted = await insertListPlaces(
      ctx,
      list._id,
      userId,
      savePlaces(await visibleSave(ctx, item), city).filter(
        (place) => args.name === undefined || place.name === args.name,
      ),
      Date.now(),
    );
    return inserted.length;
  },
});

const SAVE_PLACE_SCAN = MAX_ITEM_PLACES * MAX_LISTS_PER_USER;

async function addedFromSave(
  ctx: QueryCtx,
  itemId: Id<"items">,
  userId: Id<"users">,
): Promise<Doc<"sharedListPlaces">[]> {
  return await ctx.db
    .query("sharedListPlaces")
    .withIndex("by_item_and_added_by", (q) =>
      q.eq("itemId", itemId).eq("addedBy", userId),
    )
    .take(SAVE_PLACE_SCAN);
}

export const listsWithSave = authedQuery({
  args: { itemId: v.id("items") },
  returns: v.array(v.id("sharedLists")),
  handler: async (ctx, args) => {
    const places = await addedFromSave(ctx, args.itemId, ctx.userId);
    return [...new Set(places.map((place) => place.listId))];
  },
});

export const removeSavePlaces = authedMutation({
  args: { listId: v.id("sharedLists"), itemId: v.id("items") },
  returns: v.number(),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const list = await requireEditableList(ctx, args.listId, userId);
    const fromSave = await addedFromSave(ctx, args.itemId, userId);
    const rows =
      fromSave.length < SAVE_PLACE_SCAN
        ? fromSave
        : await listPlaces(ctx, list._id);
    const own = rows.filter(
      (place) =>
        place.listId === list._id &&
        place.addedBy === userId &&
        place.itemId === args.itemId,
    );
    return await removePlaces(ctx, list, own);
  },
});

export const addSharedListPlace = authedMutation({
  args: { listId: v.id("sharedLists"), place: sharedPlaceInputValidator },
  returns: v.id("sharedListPlaces"),
  handler: async (ctx, args) => {
    const { userId } = ctx;
    const list = await requireAddableList(ctx, args.listId, userId);
    const next = foundPlace(args.place);
    const rows = await listPlaces(ctx, list._id);
    const existing = rows.find((row) => sameTripPlace(row, next));
    if (existing !== undefined) return existing._id;
    const [placeId] = await insertListPlaces(
      ctx,
      list._id,
      userId,
      [next],
      Date.now(),
      rows,
    );
    if (placeId === undefined) throw new Error("List is full");
    return placeId;
  },
});

export const removeSharedListPlace = authedMutation({
  args: { placeId: v.id("sharedListPlaces") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { list, place } = await memberPlace(ctx, args.placeId, ctx.userId);
    await removePlaces(ctx, list, [place]);
    return null;
  },
});

export const setSharedListPlaceVisited = authedMutation({
  args: {
    placeId: v.id("sharedListPlaces"),
    visited: v.boolean(),
    stamp: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { place } = await memberPlace(ctx, args.placeId, ctx.userId);
    const went = wentWith(place, ctx.userId, args.visited);
    await ctx.db.patch(place._id, {
      visitedAt: args.visited
        ? Date.now()
        : (went ?? []).length > 0
          ? (place.visitedAt ?? Date.now())
          : undefined,
      went,
    });
    if (args.stamp === true || !args.visited) {
      await stampListPlace(ctx, ctx.userId, place, args.visited);
    }
    return null;
  },
});

export const setSharedListPlaceWent = authedMutation({
  args: { placeId: v.id("sharedListPlaces"), went: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { place } = await memberPlace(ctx, args.placeId, ctx.userId);
    const mine = (place.went ?? []).some(
      (entry) => entry.userId === ctx.userId,
    );
    if (mine !== args.went) {
      const went = wentWith(place, ctx.userId, args.went);
      const anyone = (went ?? []).length > 0;
      await ctx.db.patch(place._id, {
        went,
        visitedAt: anyone ? (place.visitedAt ?? Date.now()) : undefined,
      });
    }
    await stampListPlace(ctx, ctx.userId, place, args.went);
    return null;
  },
});

export const markSharedListSeen = authedMutation({
  args: { listId: v.id("sharedLists") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const found = await memberList(ctx, args.listId, ctx.userId);
    if (found !== null) {
      await ctx.db.patch(found.membership._id, { seenAt: Date.now() });
    }
    return null;
  },
});

async function listAiAllowed(
  ctx: QueryCtx,
  userId: Id<"users">,
  places: { addedBy: Id<"users"> }[],
): Promise<boolean> {
  for (const id of new Set([userId, ...places.map((p) => p.addedBy)])) {
    if (!(await aiAllowed(ctx, id))) return false;
  }
  return true;
}

async function coveredNow(
  ctx: MutationCtx,
  list: Doc<"sharedLists">,
  userId: Id<"users">,
): Promise<boolean> {
  return await listCovered(ctx, list, userId, (id) =>
    hasProEntitlement(ctx, id),
  );
}

export async function requireCoveredList(
  ctx: MutationCtx,
  listId: Id<"sharedLists">,
  userId: Id<"users">,
): Promise<Doc<"sharedLists">> {
  const { list } = await requireMember(ctx, listId, userId);
  if (!(await coveredNow(ctx, list, userId))) throw saveError("pro_required");
  return list;
}

export async function requirePlanAccess(
  ctx: MutationCtx,
  plan: Doc<"tripPlans">,
  userId: Id<"users">,
): Promise<void> {
  if (plan.listId !== undefined) {
    const found = await memberList(ctx, plan.listId, userId);
    if (found !== null && (await coveredNow(ctx, found.list, userId))) return;
  }
  await requireProEntitlement(ctx, userId);
}

async function ownSaveId(
  ctx: QueryCtx,
  place: Doc<"sharedListPlaces">,
  userId: Id<"users">,
): Promise<Id<"items"> | undefined> {
  if (place.addedBy !== userId || place.itemId === undefined) return undefined;
  const item = await ctx.db.get(place.itemId);
  return item !== null && item.userId === userId ? item._id : undefined;
}

function youWent(row: Doc<"sharedListPlaces">, userId: Id<"users">): boolean {
  const went = row.went ?? [];
  if (went.length === 0) return row.visitedAt !== undefined;
  return went.some((entry) => entry.userId === userId);
}

async function listPlanRows(
  ctx: QueryCtx,
  listId: Id<"sharedLists">,
  userId: Id<"users">,
  city: string,
) {
  const wanted = cityKey(city);
  const inCity = (await listPlaces(ctx, listId)).filter(
    (row) => cityKey(row.city) === wanted,
  );
  const visits = await userVisits(ctx, userId);
  const visited = visitMatcher(visits, inCity);
  const rows = inCity.filter((row) => !youWent(row, userId) && !visited(row));
  return { inCity, rows, visits };
}

export const listDateStarts = authedQuery({
  args: { listId: v.id("sharedLists"), city: v.string() },
  returns: v.array(dateStartValidator),
  handler: async (ctx, { listId, city }) => {
    if (!(await memberList(ctx, listId, ctx.userId))) return [];
    const { rows } = await listPlanRows(ctx, listId, ctx.userId, city);
    return rows.map(({ name, lat, lng, appleId }) => ({
      name,
      lat,
      lng,
      appleId,
    }));
  },
});

export async function claimListPlan(
  ctx: MutationCtx,
  listId: Id<"sharedLists">,
  userId: Id<"users">,
  city: string,
  options: { bucket: "makePlan" | "createTripPlan"; needsPlaces: boolean },
): Promise<ListPlanClaim> {
  const list = await requireCoveredList(ctx, listId, userId);
  const { inCity, rows, visits } = await listPlanRows(
    ctx,
    list._id,
    userId,
    city,
  );
  if (options.needsPlaces && rows.length === 0) {
    throw new Error("No places in this city");
  }
  await rateLimiter.limit(ctx, options.bucket, { key: userId, throws: true });
  const places: ListPlanClaim["places"] = [];
  for (const row of rows) {
    const itemId = await ownSaveId(ctx, row, userId);
    places.push({
      ...(itemId !== undefined ? { itemId } : {}),
      name: row.name,
      lat: row.lat,
      lng: row.lng,
      ...(row.appleId !== undefined ? { appleId: row.appleId } : {}),
      ...(row.category !== undefined ? { category: row.category } : {}),
      tags: row.tags ?? [],
      addedAt: row.addedAt,
    });
  }
  return {
    places,
    been: [
      ...new Set([
        ...unscopedVisitNames(visits),
        ...inCity.filter((row) => youWent(row, userId)).map((row) => row.name),
      ]),
    ],
    visitMarks: visits,
    removed: await userRemovals(ctx, userId),
    aiAllowed: await listAiAllowed(ctx, userId, rows),
  };
}

export const claimListSearchInternal = internalMutation({
  args: { listId: v.id("sharedLists"), city: v.string() },
  returns: v.object({
    city: v.string(),
    centre: v.null(),
    aiAllowed: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const list = await requireCoveredList(ctx, args.listId, userId);
    const city = tidyText(args.city, MAX_CITY_CHARS);
    if (city === undefined) throw new Error("City required");
    const wanted = cityKey(city);
    const cities = listCities(list, await listPlaces(ctx, list._id));
    if (!cities.some((known) => cityKey(known) === wanted)) {
      throw new Error("City not on this list");
    }
    await rateLimiter.limit(ctx, "sharedListSearch", {
      key: userId,
      throws: true,
    });
    return { city, centre: null, aiAllowed: await aiAllowed(ctx, userId) };
  },
});
