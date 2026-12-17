// @vitest-environment edge-runtime
import * as fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { MAX_SYNC_ATTEMPTS } from "./legalConsentSync";
import { TERMS_VERSION } from "./model/legalConsent";
import { newConvexTest } from "./test.setup";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("REVENUECAT_API_KEY", "test-api-key");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function consentRow(t: ReturnType<typeof newConvexTest>, userId: Id<"users">) {
  return t.run((ctx) =>
    ctx.db
      .query("legalConsents")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .unique(),
  );
}

describe("refund consent sync", () => {
  it("stops retrying a failing grant at the attempt cap, never stops a withdrawal, and starts over on a new decision", async () => {
    const seen = { stopped: 0, withdrawnPastCap: 0 };
    await fc.assert(
      fc.asyncProperty(
        fc.boolean(),
        fc.oneof(
          fc.integer({ min: 1, max: MAX_SYNC_ATTEMPTS + 6 }),
          fc.constantFrom(
            MAX_SYNC_ATTEMPTS - 1,
            MAX_SYNC_ATTEMPTS,
            MAX_SYNC_ATTEMPTS + 1,
          ),
        ),
        async (grant, failures) => {
          const t = newConvexTest();
          const userId = await t.run((ctx) => ctx.db.insert("users", {}));
          const user = t.withIdentity({ subject: `${userId}|session` });
          const row = () => consentRow(t, userId);
          const review = (accepted: boolean) =>
            user.mutation(api.legalConsent.review, {
              version: TERMS_VERSION,
              accepted,
            });
          const send = async () => {
            const consent = (await row())!;
            vi.setSystemTime(Math.max(Date.now(), consent.nextSyncAt));
            await t.action(internal.legalConsentSync.send, {
              id: consent._id,
            });
          };

          const fetchMock = vi.fn().mockResolvedValue(Response.json({}));
          vi.stubGlobal("fetch", fetchMock);
          await review(!grant);
          await send();
          expect((await row())?.syncState).toBe("synced");
          vi.setSystemTime(Date.now() + 1000);
          await review(grant);

          fetchMock.mockReset();
          fetchMock.mockRejectedValue(new Error("down"));
          for (let i = 0; i < failures; i++) await send();

          const stored = (await row())!;
          if (grant) {
            expect(fetchMock).toHaveBeenCalledTimes(
              Math.min(failures, MAX_SYNC_ATTEMPTS),
            );
            expect(stored.syncState).toBe(
              failures >= MAX_SYNC_ATTEMPTS ? "failed" : "pending",
            );
            if (failures >= MAX_SYNC_ATTEMPTS) seen.stopped++;
          } else {
            expect(fetchMock).toHaveBeenCalledTimes(failures);
            expect(stored.syncState).toBe("pending");
            if (failures > MAX_SYNC_ATTEMPTS) seen.withdrawnPastCap++;
          }

          vi.setSystemTime(Date.now() + 1000);
          fetchMock.mockReset();
          fetchMock.mockResolvedValue(Response.json({}));
          await review(!grant);
          expect(await row()).toMatchObject({
            syncState: "pending",
            attempts: 0,
          });
          await send();
          expect((await row())?.syncState).toBe("synced");
        },
      ),
      {
        numRuns: 25,
        examples: [
          [true, MAX_SYNC_ATTEMPTS],
          [false, MAX_SYNC_ATTEMPTS + 1],
        ],
      },
    );
    expect(seen.stopped).toBeGreaterThan(0);
    expect(seen.withdrawnPastCap).toBeGreaterThan(0);
  });
});
