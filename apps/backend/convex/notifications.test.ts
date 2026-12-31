// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import type { TestConvexForDataModel } from "convex-test";
import { api } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";
import { sha256Hex } from "./model/captureTokens";
import { newConvexTest, signedInUser, type TestBackend } from "./test.setup";

type TestCtx = TestConvexForDataModel<DataModel>;

let userA = "";
let userB = "";

async function signInA(backend = newConvexTest()): Promise<TestCtx> {
  const { t, userId } = await signedInUser(backend);
  userA = userId;
  return t;
}

async function signInB(backend: TestBackend): Promise<TestCtx> {
  const { t, userId } = await signedInUser(backend);
  userB = userId;
  return t;
}

async function disableDevice(t: TestBackend) {
  await t.run(async (ctx) => {
    const device = await ctx.db
      .query("notificationDevices")
      .withIndex("by_token", (q) => q.eq("token", "token-a"))
      .unique();
    await ctx.db.patch(device!._id, { enabled: false });
  });
}

async function seedItem(
  t: TestCtx,
  userId: string,
  type: "image" | "link" | "note",
) {
  return await t.run(async (ctx) => {
    return await ctx.db.insert("items", {
      userId,
      type,
      status: "ready",
      title: `${type} save`,
      tags: [type],
      searchText: `${type} save`,
    });
  });
}

describe("notification settings and devices", () => {
  it("updates only the caller's device locale and accepts older clients", async () => {
    const t = newConvexTest();
    const owner = await signInA(t);
    const attacker = await signInB(t);
    await owner.mutation(api.notifications.registerDevice, {
      token: "token-a",
      platform: "ios",
    });
    const device = () =>
      t.run((ctx) => ctx.db.query("notificationDevices").unique());
    expect((await device())?.locale).toBeUndefined();
    await owner.mutation(api.notifications.registerDevice, {
      token: "token-a",
      platform: "ios",
      locale: "ja",
    });
    expect((await device())?.locale).toBe("ja");
    await expect(
      attacker.mutation(api.notifications.registerDevice, {
        token: "token-a",
        platform: "ios",
        locale: "de",
      }),
    ).rejects.toThrow();
    expect((await device())?.locale).toBe("ja");
    await owner.mutation(api.notifications.registerDevice, {
      token: "token-a",
      platform: "ios",
      locale: "__proto__",
    });
    expect((await device())?.locale).toBe("en");
  });

  it.each([NaN, Infinity, -Infinity, -1e100, Number.MAX_SAFE_INTEGER, 1.5])(
    "rejects invalid nextDigestAt %s without changing preferences",
    async (nextDigestAt) => {
      const t = await signInA();
      await expect(
        t.mutation(api.notifications.setPreferences, {
          weeklyShelfEnabled: true,
          nextDigestAt,
        }),
      ).rejects.toThrow("nextDigestAt must be a valid timestamp");
      expect(
        (await t.query(api.notifications.getPreferences, {}))
          .weeklyShelfEnabled,
      ).toBe(false);
    },
  );

  it("finishes offline sign-out only for the installation holding the matching secret", async () => {
    const t = newConvexTest();
    const registrationId = crypto.randomUUID();
    const owner = await signInA(t);
    await owner.mutation(api.notifications.registerDevice, {
      token: "token-a",
      platform: "ios",
      installSecret: "install-a",
      registrationId,
    });
    await owner.mutation(api.notifications.registerDevice, {
      token: "legacy",
      platform: "ios",
    });
    const enabled = (token: string) =>
      t.run(
        async (ctx) =>
          (
            await ctx.db
              .query("notificationDevices")
              .withIndex("by_token", (q) => q.eq("token", token))
              .unique()
          )?.enabled,
      );
    for (const args of [
      { token: "token-a", installSecret: "wrong" },
      { token: "legacy", installSecret: "install-a" },
      { token: "nonexistent", installSecret: "install-a" },
    ]) {
      expect(
        await t.mutation(api.notifications.unregisterInstallation, {
          ...args,
          registrationId,
        }),
      ).toBeNull();
    }
    expect(await enabled("token-a")).toBe(true);
    expect(await enabled("legacy")).toBe(true);
    for (let retry = 0; retry < 2; retry++) {
      expect(
        await t.mutation(api.notifications.unregisterInstallation, {
          token: " token-a ",
          installSecret: "install-a",
          registrationId,
        }),
      ).toBeNull();
    }
    expect(await enabled("token-a")).toBe(false);
    expect(await enabled("legacy")).toBe(true);
    const next = await signInB(t);
    await next.mutation(api.notifications.registerDevice, {
      token: "token-a",
      platform: "ios",
      installSecret: "install-a",
      registrationId: crypto.randomUUID(),
    });
    await t.mutation(api.notifications.unregisterInstallation, {
      token: "token-a",
      installSecret: "install-a",
      registrationId,
    });
    expect(await enabled("token-a")).toBe(true);
  });

  it("moves another account's enabled token to a caller on the same install", async () => {
    const t = newConvexTest();
    const owner = await signInA(t);
    const next = await signInB(t);
    await owner.mutation(api.notifications.registerDevice, {
      token: "token-a",
      platform: "ios",
      installSecret: "install-1",
    });
    await next.mutation(api.notifications.registerDevice, {
      token: "token-a",
      platform: "ios",
      installSecret: "install-1",
    });
    expect(
      await t.run((ctx) => ctx.db.query("notificationDevices").unique()),
    ).toMatchObject({ userId: userB, enabled: true });
  });

  it("refuses a takeover with another install's secret, no secret, or a row that has none", async () => {
    const t = newConvexTest();
    const owner = await signInA(t);
    const attacker = await signInB(t);
    await owner.mutation(api.notifications.registerDevice, {
      token: "token-a",
      platform: "ios",
      installSecret: "install-1",
    });
    await owner.mutation(api.notifications.registerDevice, {
      token: "token-legacy",
      platform: "ios",
    });
    for (const attempt of [
      { token: "token-a", installSecret: "install-2" },
      { token: "token-a" },
      { token: "token-legacy", installSecret: "install-1" },
      { token: "token-legacy" },
    ]) {
      await expect(
        attacker.mutation(api.notifications.registerDevice, {
          ...attempt,
          platform: "ios",
        }),
      ).rejects.toMatchObject({
        data: {
          code: "notification_token_owned_by_another_account",
          message: expect.stringContaining("registered to another account"),
        },
      });
    }
    const devices = await t.run((ctx) =>
      ctx.db.query("notificationDevices").collect(),
    );
    expect(devices.every((device) => device.userId === userA)).toBe(true);
    expect(devices.some((device) => "installSecret" in device)).toBe(false);
  });

  it("drops a secret planted on a disabled token once its owner takes it back", async () => {
    const t = newConvexTest();
    const owner = await signInA(t);
    const attacker = await signInB(t);
    await owner.mutation(api.notifications.registerDevice, {
      token: "token-a",
      platform: "ios",
    });
    await disableDevice(t);
    await attacker.mutation(api.notifications.registerDevice, {
      token: "token-a",
      platform: "ios",
      installSecret: "planted",
    });
    await disableDevice(t);
    await owner.mutation(api.notifications.registerDevice, {
      token: "token-a",
      platform: "ios",
    });
    await expect(
      attacker.mutation(api.notifications.registerDevice, {
        token: "token-a",
        platform: "ios",
        installSecret: "planted",
      }),
    ).rejects.toMatchObject({
      data: { code: "notification_token_owned_by_another_account" },
    });
  });

  it("lets the owner refresh their own enabled token", async () => {
    const t = await signInA();
    await t.mutation(api.notifications.registerDevice, {
      token: "token-a",
      platform: "ios",
    });
    await t.mutation(api.notifications.registerDevice, {
      token: " token-a ",
      platform: "android",
    });
    const devices = await t.run((ctx) =>
      ctx.db.query("notificationDevices").collect(),
    );
    expect(devices).toHaveLength(1);
    expect(devices[0]).toMatchObject({
      userId: userA,
      platform: "android",
      enabled: true,
    });
  });

  it("supports an account switch on one device after the first account signs out", async () => {
    const t = newConvexTest();
    const first = await signInA(t);
    const second = await signInB(t);
    await first.mutation(api.notifications.registerDevice, {
      token: "token-a",
      platform: "ios",
    });
    await disableDevice(t);
    await second.mutation(api.notifications.registerDevice, {
      token: "token-a",
      platform: "ios",
    });
    const devices = await t.run((ctx) =>
      ctx.db.query("notificationDevices").collect(),
    );
    expect(devices).toHaveLength(1);
    expect(devices[0]).toMatchObject({ userId: userB, enabled: true });
    await disableDevice(t);
    await first.mutation(api.notifications.registerDevice, {
      token: "token-a",
      platform: "ios",
    });
    expect(
      await t.run((ctx) => ctx.db.query("notificationDevices").unique()),
    ).toMatchObject({ userId: userA, enabled: true });
  });

  it("rejects an unknown timezone at registration without writing anything", async () => {
    const t = await signInA();
    await expect(
      t.mutation(api.notifications.registerDevice, {
        token: "token-a",
        platform: "ios",
        timezone: "Mars/Olympus_Mons",
      }),
    ).rejects.toThrow("Invalid timezone");
    expect(
      await t.run((ctx) => ctx.db.query("notificationDevices").collect()),
    ).toHaveLength(0);
    expect(
      await t.run((ctx) => ctx.db.query("notificationPreferences").collect()),
    ).toHaveLength(0);
  });

  it("rejects an unknown timezone in setPreferences and keeps the stored zone", async () => {
    const t = await signInA();
    await t.mutation(api.notifications.setPreferences, {
      weeklyShelfEnabled: true,
      timezone: "Europe/Paris",
    });
    await expect(
      t.mutation(api.notifications.setPreferences, {
        weeklyShelfEnabled: true,
        timezone: "Not/A_Zone",
      }),
    ).rejects.toThrow("Invalid timezone");
    expect(await t.query(api.notifications.getPreferences, {})).toMatchObject({
      weeklyShelfEnabled: true,
      timezone: "Europe/Paris",
    });
  });

  it("repairs an invalid stored zone when the settings are saved", async () => {
    const t = await signInA();
    const now = Date.now();
    await t.run((ctx) =>
      ctx.db.insert("notificationPreferences", {
        userId: userA,
        weeklyShelfEnabled: true,
        nextDigestAt: now - 1,
        timezone: "Mars/Olympus_Mons",
        updatedAt: now,
      }),
    );
    await t.mutation(api.notifications.setPreferences, {
      weeklyShelfEnabled: true,
    });
    expect((await t.query(api.notifications.getPreferences, {})).timezone).toBe(
      "UTC",
    );
  });

  it("keeps a newly registered device disabled", async () => {
    const t = await signInA();
    await t.mutation(api.notifications.registerDevice, {
      token: "ExponentPushToken[test]",
      platform: "ios",
    });

    const preferences = await t.run((ctx) =>
      ctx.db.query("notificationPreferences").unique(),
    );
    expect(preferences).toMatchObject({
      weeklyShelfEnabled: false,
    });
    expect(preferences?.nextDigestAt).toBeGreaterThan(Date.now());
    expect(preferences?.nextDigestAt).toBeLessThanOrEqual(
      Date.now() + 7 * 86400000,
    );
  });

  it("re-enables legacy sentinel preferences without inheriting the sentinel", async () => {
    const t = await signInA();
    await t.run((ctx) =>
      ctx.db.insert("notificationPreferences", {
        userId: userA,
        weeklyShelfEnabled: false,
        nextDigestAt: Number.MAX_SAFE_INTEGER,
        timezone: "America/New_York",
        updatedAt: Date.now(),
      }),
    );
    await t.mutation(api.notifications.setPreferences, {
      weeklyShelfEnabled: true,
    });
    const preferences = await t.query(api.notifications.getPreferences, {});
    expect(preferences.nextDigestAt).toBeGreaterThan(Date.now());
    expect(preferences.nextDigestAt).toBeLessThanOrEqual(
      Date.now() + 7 * 86400000,
    );
  });

  it("preserves a real schedule when disabled and repairs it if stale on enable", async () => {
    const t = await signInA();
    await t.mutation(api.notifications.setPreferences, {
      weeklyShelfEnabled: true,
    });
    const initial = await t.query(api.notifications.getPreferences, {});
    await t.mutation(api.notifications.setPreferences, {
      weeklyShelfEnabled: false,
    });
    const stored = await t.run((ctx) =>
      ctx.db.query("notificationPreferences").unique(),
    );
    expect(stored?.nextDigestAt).toBe(initial.nextDigestAt);
    await t.run(async (ctx) => {
      if (stored)
        await ctx.db.patch(stored._id, { nextDigestAt: Date.now() - 86400000 });
    });
    await t.mutation(api.notifications.setPreferences, {
      weeklyShelfEnabled: true,
    });
    expect(
      (await t.query(api.notifications.getPreferences, {})).nextDigestAt,
    ).toBeGreaterThan(Date.now());
  });

  it("starts disabled until the user opts in", async () => {
    const t = await signInA();

    expect(await t.query(api.notifications.getPreferences, {})).toMatchObject({
      weeklyShelfEnabled: false,
      nextDigestAt: null,
    });
  });

  it("records opens of the caller's own saves only", async () => {
    const backend = newConvexTest();
    const t = await signInA(backend);
    const mine = await seedItem(t, userA, "link");
    const other = await signInB(backend);
    await t.mutation(api.notifications.markItemOpened, { itemId: mine });
    await t.mutation(api.notifications.markItemOpened, { itemId: mine });
    await other.mutation(api.notifications.markItemOpened, { itemId: mine });

    expect(
      await t.run((ctx) => ctx.db.query("itemReads").collect()),
    ).toMatchObject([{ userId: userA, itemId: mine }]);
  });
});

describe("native push tokens on a registration", () => {
  const device = (t: TestCtx) =>
    t.run((ctx) => ctx.db.query("notificationDevices").unique());

  it("stores a trimmed native token with its kind and keeps the Expo token", async () => {
    const t = await signInA();
    await t.mutation(api.notifications.registerDevice, {
      token: "ExponentPushToken[a]",
      platform: "android",
      nativeToken: "  fcm-token  ",
      nativeKind: "fcm",
    });
    expect(await device(t)).toMatchObject({
      token: "ExponentPushToken[a]",
      nativeToken: "fcm-token",
      nativeKind: "fcm",
    });
    await t.mutation(api.notifications.registerDevice, {
      token: "ExponentPushToken[a]",
      platform: "android",
      nativeToken: "fcm-rotated",
      nativeKind: "fcm",
    });
    expect(await device(t)).toMatchObject({
      nativeToken: "fcm-rotated",
      nativeKind: "fcm",
    });
  });

  it("disables another account's row from the same install that points at the same native token", async () => {
    const t = newConvexTest();
    const first = await signInA(t);
    const second = await signInB(t);
    await first.mutation(api.notifications.registerDevice, {
      token: "ExponentPushToken[old]",
      platform: "ios",
      nativeToken: "apns-shared",
      nativeKind: "apns",
      installSecret: "install-one",
    });
    await second.mutation(api.notifications.registerDevice, {
      token: "ExponentPushToken[new]",
      platform: "ios",
      nativeToken: "apns-shared",
      nativeKind: "apns",
      installSecret: "install-one",
    });
    const rows = await t.run((ctx) =>
      ctx.db.query("notificationDevices").collect(),
    );
    expect(
      rows.map(({ userId, token, enabled }) => ({ userId, token, enabled })),
    ).toEqual([
      { userId: userA, token: "ExponentPushToken[old]", enabled: false },
      { userId: userB, token: "ExponentPushToken[new]", enabled: true },
    ]);
  });

  it("disables the caller's own older row for the same native token", async () => {
    const t = await signInA();
    await t.mutation(api.notifications.registerDevice, {
      token: "ExponentPushToken[before-reinstall]",
      platform: "android",
      nativeToken: "fcm-shared",
      nativeKind: "fcm",
      installSecret: "install-one",
    });
    await t.mutation(api.notifications.registerDevice, {
      token: "ExponentPushToken[after-reinstall]",
      platform: "android",
      nativeToken: "fcm-shared",
      nativeKind: "fcm",
      installSecret: "install-one",
    });
    await t.mutation(api.notifications.registerDevice, {
      token: "ExponentPushToken[after-reinstall]",
      platform: "android",
      nativeToken: "fcm-shared",
      nativeKind: "fcm",
      installSecret: "install-one",
    });
    const rows = await t.run((ctx) =>
      ctx.db.query("notificationDevices").collect(),
    );
    expect(rows.map(({ token, enabled }) => ({ token, enabled }))).toEqual([
      { token: "ExponentPushToken[before-reinstall]", enabled: false },
      { token: "ExponentPushToken[after-reinstall]", enabled: true },
    ]);
  });

  it("leaves another install's row alone when only the native token matches", async () => {
    const t = newConvexTest();
    const first = await signInA(t);
    const second = await signInB(t);
    await first.mutation(api.notifications.registerDevice, {
      token: "ExponentPushToken[victim]",
      platform: "ios",
      nativeToken: "apns-shared",
      nativeKind: "apns",
      installSecret: "victim-install",
    });
    await second.mutation(api.notifications.registerDevice, {
      token: "ExponentPushToken[other]",
      platform: "ios",
      nativeToken: "apns-shared",
      nativeKind: "apns",
      installSecret: "other-install",
    });
    await second.mutation(api.notifications.registerDevice, {
      token: "ExponentPushToken[no-secret]",
      platform: "ios",
      nativeToken: "apns-shared",
      nativeKind: "apns",
    });
    const rows = await t.run((ctx) =>
      ctx.db.query("notificationDevices").collect(),
    );
    expect(rows.every((row) => row.enabled)).toBe(true);
  });

  it("retires every stale row for the install, not just the first batch", async () => {
    const t = await signInA();
    const installSecretHash = await sha256Hex("install-one");
    await t.run(async (ctx) => {
      for (let index = 0; index < 45; index += 1) {
        await ctx.db.insert("notificationDevices", {
          userId: userA,
          token: `ExponentPushToken[stale-${index}]`,
          platform: "ios",
          nativeToken: `apns-${index}`,
          nativeKind: "apns",
          installSecretHash,
          enabled: true,
          lastSeenAt: index,
        });
      }
    });
    await t.mutation(api.notifications.registerDevice, {
      token: "ExponentPushToken[current]",
      platform: "ios",
      nativeToken: "apns-many",
      nativeKind: "apns",
      installSecret: "install-one",
    });
    const enabled = await t.run((ctx) =>
      ctx.db
        .query("notificationDevices")
        .collect()
        .then((rows) => rows.filter((row) => row.enabled)),
    );
    expect(enabled.map((row) => row.token)).toEqual([
      "ExponentPushToken[current]",
    ]);
  });

  it("disables an Expo-era row from the same install that has no native token", async () => {
    const t = newConvexTest();
    const first = await signInA(t);
    const second = await signInB(t);
    await first.mutation(api.notifications.registerDevice, {
      token: "ExponentPushToken[expo-era]",
      platform: "ios",
      installSecret: "install-one",
    });
    await second.mutation(api.notifications.registerDevice, {
      token: "ExponentPushToken[swift]",
      platform: "ios",
      nativeToken: "apns-new",
      nativeKind: "apns",
      installSecret: "install-one",
    });
    const rows = await t.run((ctx) =>
      ctx.db.query("notificationDevices").collect(),
    );
    expect(
      rows.map(({ userId, token, enabled }) => ({ userId, token, enabled })),
    ).toEqual([
      { userId: userA, token: "ExponentPushToken[expo-era]", enabled: false },
      { userId: userB, token: "ExponentPushToken[swift]", enabled: true },
    ]);
  });

  it("leaves rows from other installs alone", async () => {
    const t = newConvexTest();
    const first = await signInA(t);
    const second = await signInB(t);
    await first.mutation(api.notifications.registerDevice, {
      token: "ExponentPushToken[a]",
      platform: "ios",
      nativeToken: "apns-a",
      nativeKind: "apns",
      installSecret: "install-a",
    });
    await second.mutation(api.notifications.registerDevice, {
      token: "ExponentPushToken[b]",
      platform: "ios",
      nativeToken: "apns-b",
      nativeKind: "apns",
      installSecret: "install-b",
    });
    const rows = await t.run((ctx) =>
      ctx.db.query("notificationDevices").collect(),
    );
    expect(rows.every((row) => row.enabled)).toBe(true);
  });

  it("clears the native token when an old build registers without it", async () => {
    const t = await signInA();
    await t.mutation(api.notifications.registerDevice, {
      token: "ExponentPushToken[a]",
      platform: "ios",
      nativeToken: "abc123",
      nativeKind: "apns-sandbox",
    });
    await t.mutation(api.notifications.registerDevice, {
      token: "ExponentPushToken[a]",
      platform: "ios",
    });
    const row = await device(t);
    expect(row?.enabled).toBe(true);
    expect(row).not.toHaveProperty("nativeToken");
    expect(row).not.toHaveProperty("nativeKind");
  });

  it.each([
    [{ nativeToken: "abc" }, "ios"],
    [{ nativeKind: "apns" }, "ios"],
    [{ nativeToken: "   ", nativeKind: "apns" }, "ios"],
    [{ nativeToken: "a".repeat(4097), nativeKind: "apns" }, "ios"],
    [{ nativeToken: "abc", nativeKind: "fcm" }, "ios"],
    [{ nativeToken: "abc", nativeKind: "apns" }, "android"],
    [{ nativeToken: "abc", nativeKind: "apns-sandbox" }, "android"],
  ] as const)(
    "refuses %o on %s and writes nothing",
    async (native, platform) => {
      const t = await signInA();
      await expect(
        t.mutation(api.notifications.registerDevice, {
          token: "ExponentPushToken[a]",
          platform,
          ...native,
        }),
      ).rejects.toThrow("Invalid native push token");
      expect(await device(t)).toBeNull();
    },
  );

  it("keeps refusing another account's enabled token, native token or not", async () => {
    const backend = newConvexTest();
    const owner = await signInA(backend);
    const other = await signInB(backend);
    await owner.mutation(api.notifications.registerDevice, {
      token: "ExponentPushToken[a]",
      platform: "android",
      nativeToken: "fcm-owner",
      nativeKind: "fcm",
    });
    await expect(
      other.mutation(api.notifications.registerDevice, {
        token: "ExponentPushToken[a]",
        platform: "android",
        nativeToken: "fcm-other",
        nativeKind: "fcm",
      }),
    ).rejects.toMatchObject({
      data: { code: "notification_token_owned_by_another_account" },
    });
    expect(await device(owner)).toMatchObject({
      userId: userA,
      nativeToken: "fcm-owner",
    });
  });
});
