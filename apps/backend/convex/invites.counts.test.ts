// @vitest-environment edge-runtime
import { assert, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { INVITE_YEARLY_CAP } from "./model/invite";
import { newConvexTest, signedInUser, type TestBackend } from "./test.setup";
import {
  DAY,
  enableInvites,
  fixture,
  sweepInvites,
} from "./invites.test.helpers";

beforeEach(enableInvites);

function useLegacyCode(backend: TestBackend) {
  return backend.run(async (ctx) => {
    const code = await ctx.db.query("inviteCodes").unique();
    assert(code, "Expected the initial invite code");
    await ctx.db.replace(code._id, { userId: code.userId, code: code.code });
    return code._id;
  });
}

describe("invite counts", () => {
  it("counts every pending friend past 100 and drops each friend only once", async () => {
    const f = await fixture();
    await f.redeem(f.code);
    for (let i = 0; i < 100; i++) {
      const friend = await signedInUser(f.backend);
      expect(await f.redeem(f.code, friend)).toEqual({ status: "applied" });
    }
    expect(await f.sharerView()).toMatchObject({ pendingFriends: 101 });
    await f.friend.t.mutation(api.users.deleteCurrentUserAccount, {});
    expect(await f.sharerView()).toMatchObject({ pendingFriends: 100 });
    await f.drain();
    expect(await f.sharerView()).toMatchObject({
      pendingFriends: 0,
      earnedMonths: 0,
    });
  });

  it("keeps older counts accurate when redemptions and deletions fall between backfill pages", async () => {
    const f = await fixture();
    const referrerId = f.referrer.userId;
    await useLegacyCode(f.backend);
    await f.backend.run(async (ctx) => {
      for (let i = 0; i < 600; i++) {
        await ctx.db.insert("invites", {
          referrerId,
          friendId:
            i === 599 ? f.friend.userId : await ctx.db.insert("users", {}),
          status: i < 101 ? "rewarded" : "pending",
        });
      }
    });
    expect(await f.sharerView()).toMatchObject({
      pendingFriends: 499,
      earnedMonths: 101,
    });
    await f.backend.mutation(internal.invites.backfillCounts, { referrerId });
    await f.friend.t.mutation(api.users.deleteCurrentUserAccount, {});
    await f.redeem(f.code, await signedInUser(f.backend));
    await f.backend.mutation(internal.invites.backfillCounts, { referrerId });
    await f.backend.mutation(internal.invites.backfillCounts, { referrerId });
    expect(await f.sharerView()).toMatchObject({
      pendingFriends: 499,
      earnedMonths: 101,
    });
    await f.drain();
    expect(await f.sharerView()).toMatchObject({
      pendingFriends: 498,
      earnedMonths: 101,
    });
  });

  it("counts older rows on the next redemption and skips a deleting referrer", async () => {
    const f = await fixture();
    const referrerId = f.referrer.userId;
    const codeId = await useLegacyCode(f.backend);
    await f.backend.run((ctx) =>
      ctx.db.insert("invites", { referrerId, status: "rewarded" }),
    );
    await f.redeem(f.code);
    await f.drain();
    const stored = await f.backend.run((ctx) => ctx.db.get(codeId));
    expect(stored?.counts).toEqual({ pendingFriends: 0, earnedMonths: 1 });
    await f.backend.run(async (ctx) => {
      await ctx.db.insert("invites", { referrerId, status: "rewarded" });
      await ctx.db.patch(referrerId, { deleting: true });
    });
    await f.backend.mutation(internal.invites.backfillCounts, { referrerId });
    expect(await f.backend.run((ctx) => ctx.db.get(codeId))).toEqual(stored);
  });

  it("keeps sharing and claims available while an idle oversized code catches up", async () => {
    const backend = newConvexTest({ transactionLimits: true });
    const { userId: referrerId, t } = await signedInUser(backend);
    const claimedAt = Date.now();
    await backend.run(async (ctx) => {
      await ctx.db.insert("inviteCodes", {
        userId: referrerId,
        code: "ABCDEFGH",
      });
      await ctx.db.insert("invites", {
        referrerId,
        status: "rewarded",
        claimedAt,
      });
      for (let i = 0; i < 15_001; i++) {
        await ctx.db.insert("invites", { referrerId, status: "pending" });
      }
    });
    const controls = {
      code: "ABCDEFGH",
      redeemUntil: expect.any(Number),
      earnedMonths: 1,
      yearlyCap: INVITE_YEARLY_CAP,
      claimsCountUntil: [claimedAt + 365 * DAY],
    };
    expect(await t.query(api.invites.getInvite, {})).toMatchObject({
      ...controls,
      pendingFriends: 14_999,
    });
    await sweepInvites(backend);
    expect(await t.query(api.invites.getInvite, {})).toMatchObject({
      ...controls,
      pendingFriends: 15_001,
    });
  });

  it("uses the enabled invite sweep to count idle codes once and skip deleting owners", async () => {
    const backend = newConvexTest({ transactionLimits: true });
    const { t, userId } = await signedInUser(backend);
    const other = await signedInUser(backend);
    const deleting = await signedInUser(backend);
    const codeIds = await backend.run(async (ctx) => {
      const ids = [];
      for (const referrerId of [userId, other.userId, deleting.userId]) {
        ids.push(
          await ctx.db.insert("inviteCodes", {
            userId: referrerId,
            code: String(ids.length),
          }),
        );
        await ctx.db.insert("invites", { referrerId, status: "pending" });
        await ctx.db.insert("invites", { referrerId, status: "rewarded" });
        await ctx.db.insert("invites", { referrerId, status: "lapsed" });
      }
      await ctx.db.patch(deleting.userId, { deleting: true });
      return ids;
    });
    vi.stubEnv("INVITES_ENABLED", "false");
    await sweepInvites(backend);
    expect(
      (await backend.run((ctx) => ctx.db.get(codeIds[0])))?.counts,
    ).toBeUndefined();
    vi.stubEnv("INVITES_ENABLED", "true");
    await sweepInvites(backend);
    await sweepInvites(backend);
    const expected = { pendingFriends: 1, earnedMonths: 1 };
    for (const id of codeIds.slice(0, 2)) {
      expect((await backend.run((ctx) => ctx.db.get(id)))?.counts).toEqual(
        expected,
      );
    }
    expect(
      (await backend.run((ctx) => ctx.db.get(codeIds[2])))?.counts,
    ).toBeUndefined();
    expect(await t.query(api.invites.getInvite, {})).toMatchObject(expected);
    const jobs = await backend.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    expect(jobs.length).toBeGreaterThan(0);
    expect(jobs.every((job) => job.name.includes("backfillIdle"))).toBe(true);
    expect(jobs.length).toBeLessThanOrEqual(2);
  });

  it("reaches an idle owner beyond a full batch of unavailable codes without writing to them", async () => {
    const backend = newConvexTest({ transactionLimits: true });
    const { userId } = await signedInUser(backend);
    const codeId = await backend.run(async (ctx) => {
      const unavailable = await ctx.db.insert("users", { deleting: true });
      for (let i = 0; i < 251; i++) {
        await ctx.db.insert("invites", {
          referrerId: unavailable,
          status: "rewarded",
        });
      }
      await ctx.db.insert("invites", { referrerId: userId, status: "pending" });
      return await ctx.db.insert("inviteCodes", { userId, code: "ABCDEFGH" });
    });
    await sweepInvites(backend);
    const stored = await backend.run((ctx) => ctx.db.get(codeId));
    expect(stored?.counts).toEqual({ pendingFriends: 1, earnedMonths: 0 });
    const invites = await backend.run((ctx) =>
      ctx.db.query("invites").collect(),
    );
    expect(invites.filter((row) => row.counted)).toMatchObject([
      { referrerId: userId },
    ]);
  });
});
