import { convexTest } from "convex-test";
import { register as registerGeospatial } from "@convex-dev/geospatial/test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { AI_CONSENT_VERSION } from "./model/aiConsent";
import { senderOf } from "./model/providerRefs";
import schema from "./schema";
import { expect, vi } from "vitest";
import type { FunctionArgs, WithoutSystemFields } from "convex/server";
import { syncSavePlace } from "./model/savePlaces";
import { api, internal } from "./_generated/api";

type SaveFields = WithoutSystemFields<Doc<"items">>;

export async function insertSave(
  ctx: MutationCtx,
  save: SaveFields,
): Promise<Id<"items">> {
  const id = await ctx.db.insert("items", save);
  await syncSavePlace(ctx, id);
  return id;
}

export async function patchSave(
  ctx: MutationCtx,
  id: Id<"items">,
  fields: Partial<SaveFields>,
): Promise<void> {
  await ctx.db.patch(id, fields);
  await syncSavePlace(ctx, id);
}

export async function storeCurrentPins(
  t: ReturnType<typeof newConvexTest>,
  args: Omit<FunctionArgs<typeof internal.placePins.storePins>, "version">,
) {
  const lookup = await t.query(internal.placePins.toLocate, {
    itemId: args.itemId,
  });
  if (lookup === null) throw new Error("Expected an eligible pin lookup");
  return t.mutation(internal.placePins.storePins, {
    ...args,
    version: lookup.version,
    pinsVersion: lookup.pinsVersion,
  });
}

export function revenuecatSnapshot({
  entitlement = "Shelvr Pro",
  productId,
  expiresAt = Date.now() + 60_000,
  graceUntil,
  periodType = "normal",
  store,
}: {
  entitlement?: string;
  productId?: string;
  expiresAt?: number;
  graceUntil?: number;
  periodType?: string;
  store?: string;
} = {}) {
  return {
    request_date_ms: Date.now(),
    subscriber: {
      entitlements: productId
        ? {
            [entitlement]: {
              product_identifier: productId,
              expires_date: new Date(expiresAt).toISOString(),
              ...(graceUntil === undefined
                ? {}
                : {
                    grace_period_expires_date: new Date(
                      graceUntil,
                    ).toISOString(),
                  }),
            },
          }
        : {},
      subscriptions: productId
        ? { [productId]: { period_type: periodType, store } }
        : {},
    },
  };
}

export function stubRevenueCatFetch(body: unknown) {
  const fetchMock = vi.fn().mockImplementation(async () => Response.json(body));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const modules = import.meta.glob(["./**/*.ts", "!./**/*.test.ts"]);

export function newConvexTest(
  options: {
    transactionLimits?: boolean | { bytesRead: number };
    schema?: typeof schema;
  } = {},
) {
  const t = convexTest({ schema, modules, ...options });
  registerRateLimiter(t);
  registerGeospatial(t);
  return t;
}

export type TestBackend = ReturnType<typeof newConvexTest>;

/** A users row that has chosen Allow on the Gemini ask, as every account must before AI runs. */
export async function insertConsentingUser(
  ctx: MutationCtx,
  fields: { email?: string } = {},
): Promise<Id<"users">> {
  const userId = await ctx.db.insert("users", fields);
  await ctx.db.insert("aiConsents", {
    userId,
    status: "granted",
    version: AI_CONSENT_VERSION,
    updatedAt: Date.now(),
  });
  return userId;
}

/** Replaces the account's Gemini answer. */
export async function setTestConsent(
  ctx: MutationCtx,
  userId: string,
  status: "granted" | "declined",
  version: number = AI_CONSENT_VERSION,
): Promise<void> {
  const row = await ctx.db
    .query("aiConsents")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
  const values = { status, version, updatedAt: Date.now() };
  if (row === null) await ctx.db.insert("aiConsents", { userId, ...values });
  else await ctx.db.patch(row._id, values);
}

export async function latestDigest(
  t: { run: TestBackend["run"] },
  userId: string,
): Promise<(Doc<"weeklyDigests"> & { items: Doc<"items">[] }) | null> {
  return await t.run(async (ctx) => {
    const digest = await ctx.db
      .query("weeklyDigests")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .first();
    if (digest === null) return null;
    const items: Doc<"items">[] = [];
    for (const itemId of digest.itemIds) {
      const item = await ctx.db.get(itemId);
      if (item !== null && item.userId === userId && item.status === "ready") {
        items.push(item);
      }
    }
    return { ...digest, items };
  });
}

export async function rotateTokenDuringApnsRefusal(
  t: TestBackend,
): Promise<() => Promise<boolean>> {
  vi.stubEnv("APNS_KEY_ID", "APNSKEY1");
  vi.stubEnv("APNS_TEAM_ID", "TEAM123456");
  vi.stubEnv("APNS_PRIVATE_KEY", "unused");
  const now = Date.now();
  await t.mutation(internal.notificationDelivery.storeProviderToken, {
    provider: "apns",
    keyId: "APNSKEY1",
    token: "provider-token",
    issuedAt: now,
    expiresAt: now + 60 * 60_000,
  });
  const device = await t.run(async (ctx) => {
    const row = (await ctx.db.query("notificationDevices").unique())!;
    await ctx.db.patch(row._id, {
      nativeToken: "old-native-token",
      nativeKind: "apns",
    });
    return row;
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      await t
        .withIdentity({ subject: `${device.userId}|session` })
        .mutation(api.notifications.registerDevice, {
          token: device.token,
          platform: "ios",
          nativeToken: "new-native-token",
          nativeKind: "apns",
        });
      return Response.json({ reason: "Unregistered" }, { status: 410 });
    }),
  );
  return async () => (await t.run((ctx) => ctx.db.get(device._id)))!.enabled;
}

export async function signedInUser(
  backend: TestBackend,
  options: {
    email?: string;
    pro?: boolean;
    session?: boolean;
    aiConsent?: "granted" | "unset";
  } = {},
): Promise<{
  userId: Id<"users">;
  sessionId: Id<"authSessions"> | undefined;
  t: ReturnType<TestBackend["withIdentity"]>;
}> {
  const { userId, sessionId } = await backend.run(async (ctx) => {
    const fields = options.email === undefined ? {} : { email: options.email };
    const userId =
      options.aiConsent === "unset"
        ? await ctx.db.insert("users", fields)
        : await insertConsentingUser(ctx, fields);
    const sessionId =
      options.session === true
        ? await ctx.db.insert("authSessions", {
            userId,
            expirationTime: Date.now() + 60_000,
          })
        : undefined;
    if (options.pro === true) {
      await ctx.db.insert("subscriptions", {
        userId,
        status: "pro",
        expiresAt: Date.now() + 365 * 24 * 60 * 60 * 1000,
        updatedAt: Date.now(),
      });
    }
    return { userId, sessionId };
  });
  return {
    userId,
    sessionId,
    t: backend.withIdentity({
      subject: `${userId}|${sessionId ?? "session-1"}`,
    }),
  };
}

export async function seedNotes(
  backend: Pick<TestBackend, "run">,
  userId: Id<"users">,
  count: number,
): Promise<void> {
  await backend.run(async (ctx) => {
    for (let i = 0; i < count; i++) {
      await ctx.db.insert("items", {
        userId,
        type: "note",
        status: "ready",
        tags: [],
        searchText: `note ${i}`,
        note: `note ${i}`,
      });
    }
  });
}

const SAVE_PLACE_FIELDS = [
  "tags",
  "cities",
  "places",
  "intents",
  "placePins",
  "storageId",
  "heroImageUrl",
  "type",
  "title",
  "url",
  "siteName",
  "author",
] as const;

export async function expectSavePlacesMatch(
  backend: Pick<TestBackend, "run">,
  userId: string,
): Promise<void> {
  const { rows, saves } = await backend.run(async (ctx) => ({
    rows: await ctx.db
      .query("savePlaces")
      .withIndex("by_user_and_savedAt", (q) => q.eq("userId", userId))
      .collect(),
    saves: await ctx.db
      .query("items")
      .withIndex("by_user_and_status", (q) =>
        q.eq("userId", userId).eq("status", "ready"),
      )
      .collect(),
  }));
  const projection = saves.map((save) => ({
    userId: save.userId,
    itemId: save._id,
    savedAt: save._creationTime,
    ...Object.fromEntries(
      SAVE_PLACE_FIELDS.flatMap((field) =>
        save[field] === undefined ? [] : [[field, save[field]]],
      ),
    ),
  }));
  expect(
    rows.map(({ _id: _id, _creationTime: _creationTime, ...row }) => row),
  ).toStrictEqual(projection);
}

export function gate(): {
  reached: Promise<void>;
  open(): void;
  hold<T>(value: T): Promise<T>;
} {
  let arrived!: () => void;
  let release!: () => void;
  const reached = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  const opened = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    reached,
    open: release,
    async hold<T>(value: T): Promise<T> {
      arrived();
      await opened;
      return value;
    },
  };
}

type RefKey = `${Doc<"placeProviderRefs">["provider"]}|${string}`;

export async function expectProviderRefsConsistent(
  t: TestBackend,
  { backfilled = true }: { backfilled?: boolean } = {},
): Promise<void> {
  const { places, refs, reviews } = await t.run(async (ctx) => ({
    places: await ctx.db.query("places").collect(),
    refs: await ctx.db.query("placeProviderRefs").collect(),
    reviews: await ctx.db.query("placeMatchReviews").collect(),
  }));
  const byId = new Map(places.map((place) => [place._id, place]));
  const surviving = (id: Id<"places">) => {
    const place = byId.get(id);
    if (place?.mergedInto === undefined) return place;
    const target = byId.get(place.mergedInto);
    return target?.mergedInto === undefined ? target : undefined;
  };
  const owner = new Map<RefKey, Id<"places">>();
  for (const ref of refs) {
    const key: RefKey = `${ref.provider}|${ref.ref}`;
    expect(owner.has(key), `one row for ${key}`).toBe(false);
    owner.set(key, ref.placeId);
    const place = byId.get(ref.placeId);
    expect(place, `${key} on an existing place`).toBeDefined();
    expect(place?.mergedInto, `${key} on a surviving place`).toBeUndefined();
  }
  const open = reviews.filter((review) => review.status === "open");
  const reviewed = new Set(
    open.map(({ provider, ref, reason }) => `${provider}|${ref}|${reason}`),
  );
  const problems = new Set(
    open.map((review) => {
      const { provider, ref, reason, placeId, field, proposedSource } = review;
      return reason === "value_conflict"
        ? `${placeId}|${field}|${proposedSource}|${reason}`
        : `${provider}|${ref}|${proposedSource}|${senderOf(review)}|${reason}`;
    }),
  );
  expect(problems.size).toBe(open.length);
  const holders = new Map<RefKey, Set<Id<"places">>>();
  for (const place of places)
    for (const provider of ["apple", "overture"] as const) {
      const ref = provider === "apple" ? place.appleId : place.overtureId;
      if (ref === undefined) continue;
      expect(
        place.mergedInto,
        "a merged place holds no mirror",
      ).toBeUndefined();
      const key: RefKey = `${provider}|${ref}`;
      const set = holders.get(key) ?? new Set();
      const survivor = surviving(place._id);
      if (survivor) set.add(survivor._id);
      holders.set(key, set);
    }
  for (const [key, set] of holders) {
    const refOwner = owner.get(key);
    if (refOwner !== undefined) set.add(refOwner);
    if (set.size > 1)
      expect(
        reviewed.has(`${key}|possible_duplicate`) ||
          reviewed.has(`${key}|provider_conflict`),
        `${key} is shared and reviewed`,
      ).toBe(true);
    else if (backfilled) expect(refOwner, `${key} has a ref`).toBeDefined();
  }
  for (const place of places) {
    if (place.mergedInto !== undefined) continue;
    for (const provider of [
      "apple",
      "overture",
      "google",
      "foursquare",
    ] as const) {
      const own = refs.filter(
        (ref) => ref.placeId === place._id && ref.provider === provider,
      );
      const active = own.filter((ref) => ref.state === "active");
      expect(
        active.length,
        `${place.name} ${provider} active refs`,
      ).toBeLessThanOrEqual(1);
      const mirror =
        provider === "apple"
          ? place.appleId
          : provider === "overture"
            ? place.overtureId
            : undefined;
      if (provider !== "apple" && provider !== "overture") continue;
      if (active.length === 1)
        expect(mirror, `${place.name} ${provider} mirror`).toBe(active[0].ref);
    }
  }
}
