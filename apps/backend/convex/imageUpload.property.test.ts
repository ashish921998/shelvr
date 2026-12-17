// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import * as fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  MAX_PHOTOS_PER_ACCOUNT,
  MAX_STORED_IMAGE_BYTES,
} from "./model/imagePolicy";
import { newConvexTest, signedInUser } from "./test.setup";

const OP = (n: number) =>
  `siri:${n.toString(16).padStart(8, "0")}-1111-4111-8111-111111111111`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
});

type Backend = ReturnType<typeof newConvexTest>;

async function seedPhotos(base: Backend, userId: Id<"users">, count: number) {
  await base.run(async (ctx) => {
    for (let i = 0; i < count; i++) {
      await ctx.db.insert("items", {
        userId,
        type: "image",
        status: "ready",
        tags: [],
        searchText: "",
      });
    }
  });
}

async function photosAndPending(base: Backend, userId: Id<"users">) {
  return await base.run(async (ctx) => {
    const photos = await ctx.db
      .query("items")
      .withIndex("by_user_and_type", (q) =>
        q.eq("userId", userId).eq("type", "image"),
      )
      .collect();
    const operations = await ctx.db.query("itemOperations").collect();
    return {
      photos: photos.length,
      pending: operations.filter(
        (op) => op.kind === "image" && op.status === "pending",
      ).length,
    };
  });
}

describe("photo uploads", () => {
  it("never lets saved photos plus pending imports pass the account limit", async () => {
    let refused = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 6 }),
        fc.integer({ min: 1, max: 10 }),
        async (room, attempts) => {
          const base = newConvexTest();
          const { userId, t } = await signedInUser(base, { pro: true });
          await seedPhotos(base, userId, MAX_PHOTOS_PER_ACCOUNT - room);
          let accepted = 0;
          for (let n = 0; n < attempts; n++) {
            const began = await t
              .mutation(api.items.beginImageImport, { operationId: OP(n) })
              .then(
                () => true,
                () => false,
              );
            if (began) accepted++;
            else refused++;
          }
          expect(accepted).toBe(Math.min(attempts, room));
          const { photos, pending } = await photosAndPending(base, userId);
          expect(photos + pending).toBeLessThanOrEqual(MAX_PHOTOS_PER_ACCOUNT);
        },
      ),
      {
        numRuns: 8,
        examples: [
          [0, 1],
          [2, 4],
        ],
      },
    );
    expect(refused).toBeGreaterThan(0);
  }, 60_000);

  it("stores no upload over the size limit", async () => {
    const outcomes = { stored: 0, refused: 0 };
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(
          0,
          1,
          MAX_STORED_IMAGE_BYTES - 1,
          MAX_STORED_IMAGE_BYTES,
          MAX_STORED_IMAGE_BYTES + 1,
          MAX_STORED_IMAGE_BYTES + 4096,
        ),
        async (size) => {
          const base = newConvexTest();
          const { t } = await signedInUser(base, { pro: true });
          const began = await t.mutation(api.items.beginImageImport, {
            operationId: OP(1),
          });
          if (began.kind !== "upload") throw new Error("Expected upload");
          const url = new URL(began.uploadUrl);
          const response = await base.fetch(url.pathname + url.search, {
            method: "POST",
            body: new Uint8Array(size),
            headers: { "content-type": "image/jpeg" },
          });
          const blobs = await base.run((ctx) =>
            ctx.db.system.query("_storage").collect(),
          );
          const op = await base.run((ctx) =>
            ctx.db.query("itemOperations").first(),
          );
          const allowed = size >= 1 && size <= MAX_STORED_IMAGE_BYTES;
          if (allowed) {
            outcomes.stored++;
            expect(response.status).toBe(200);
            expect(blobs).toHaveLength(1);
            expect(op?.storageId).toBeDefined();
          } else {
            outcomes.refused++;
            expect(response.status).toBeGreaterThanOrEqual(400);
            expect(blobs).toEqual([]);
            expect(op?.storageId).toBeUndefined();
          }
        },
      ),
      {
        numRuns: 12,
        examples: [[0], [MAX_STORED_IMAGE_BYTES], [MAX_STORED_IMAGE_BYTES + 1]],
      },
    );
    expect(outcomes.stored).toBeGreaterThan(0);
    expect(outcomes.refused).toBeGreaterThan(0);
  }, 60_000);
});

const CAPTURE_PATHS = [
  "/app-intents/capture",
  "/app-intents/image/begin",
  "/app-intents/image/finish",
];
const BODIES: Record<string, string> = {
  malformed: "{not json",
  oversized: "x".repeat(130 * 1024),
  empty: "{}",
};

describe("capture requests", () => {
  it("answer 401 to a bad token whatever the body, and read the body only after the token passes", async () => {
    const counts = { unauthorized: 0, authorized: 0 };
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...CAPTURE_PATHS),
        fc.constantFrom("malformed", "oversized", "empty"),
        fc.constantFrom("missing", "unknown", "revoked", "valid"),
        async (path, bodyKind, tokenKind) => {
          const base = newConvexTest();
          const { t } = await signedInUser(base, { pro: true });
          const valid = await t.action(api.appIntents.issueCaptureToken, {});
          if (tokenKind === "revoked") {
            await t.mutation(api.appIntents.revokeCaptureToken, {
              token: valid,
            });
          }
          const token =
            tokenKind === "missing"
              ? undefined
              : tokenKind === "unknown"
                ? "a".repeat(64)
                : valid;
          const response = await base.fetch(path, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              ...(token === undefined
                ? {}
                : { authorization: `Bearer ${token}` }),
            },
            body: BODIES[bodyKind],
          });
          if (tokenKind === "valid") {
            counts.authorized++;
            expect(response.status).not.toBe(401);
          } else {
            counts.unauthorized++;
            expect(response.status).toBe(401);
          }
        },
      ),
      { numRuns: 40 },
    );
    expect(counts.unauthorized).toBeGreaterThan(0);
    expect(counts.authorized).toBeGreaterThan(0);
  });
});
