// @vitest-environment edge-runtime
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { apnsRequest, fcmRequest, type PushMessage } from "./model/directPush";
import type { NativeKind } from "./model/notificationFields";
import { newConvexTest } from "./test.setup";
import apnsFixture from "./testdata/push/apns-request.json";
import fcmFixture from "./testdata/push/fcm-message.json";

type Device = { token: string; nativeToken?: string; nativeKind?: NativeKind };
type Call = { url: string; headers: Record<string, string>; body: string };

let apnsKey = "";
let fcmKey = "";
let calls: Call[] = [];

const pem = (der: ArrayBuffer) =>
  `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...new Uint8Array(der)))}\n-----END PRIVATE KEY-----\n`;

beforeAll(async () => {
  const ec = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  apnsKey = pem(await crypto.subtle.exportKey("pkcs8", ec.privateKey));
  const rsa = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  fcmKey = pem(await crypto.subtle.exportKey("pkcs8", rsa.privateKey));
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("SAVE_REMINDERS_ENABLED", "true");
  calls = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function configureApns(keyId = "APNSKEY1") {
  vi.stubEnv("APNS_KEY_ID", keyId);
  vi.stubEnv("APNS_TEAM_ID", "TEAM123456");
  vi.stubEnv("APNS_PRIVATE_KEY", apnsKey);
}

function configureFcm() {
  vi.stubEnv(
    "FCM_SERVICE_ACCOUNT",
    JSON.stringify({
      project_id: "shelvr-test",
      client_email: "push@shelvr-test.iam.gserviceaccount.com",
      private_key: fcmKey,
    }),
  );
}

const expoTickets = (body: string) =>
  new Response(
    JSON.stringify({
      data: (JSON.parse(body) as { to: string }[]).map(({ to }) => ({
        status: "ok",
        id: `ticket-${to}`,
      })),
    }),
  );

type Answer = (call: Call) => Response | Promise<Response>;

function stubFetch(
  answers: { apns?: Answer; fcm?: Answer; expo?: Answer } = {},
) {
  let accessTokens = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const call = {
        url,
        headers: init.headers as Record<string, string>,
        body: String(init.body),
      };
      calls.push(call);
      const host = new URL(url).host;
      if (host === "exp.host")
        return answers.expo?.(call) ?? expoTickets(call.body);
      if (host === "oauth2.googleapis.com")
        return new Response(
          JSON.stringify({
            access_token: `access-${++accessTokens}`,
            expires_in: 3600,
          }),
        );
      if (host === "fcm.googleapis.com")
        return (
          answers.fcm?.(call) ??
          new Response(JSON.stringify({ name: "projects/p/messages/1" }))
        );
      return (
        answers.apns?.(call) ??
        new Response(null, { status: 200, headers: { "apns-id": "apns-1" } })
      );
    }),
  );
}

const hosts = () => calls.map(({ url }) => new URL(url).host);
const expoTargets = () =>
  calls
    .filter(({ url }) => new URL(url).hostname === "exp.host")
    .flatMap(({ body }) =>
      (JSON.parse(body) as { to: string }[]).map(({ to }) => to),
    );

async function seed(devices: Device[]) {
  const t = newConvexTest();
  const userId = await t.run((ctx) => ctx.db.insert("users", {}));
  const itemId = await t.run(async (ctx) => {
    for (const device of devices)
      await ctx.db.insert("notificationDevices", {
        userId,
        ...device,
        registrationId: crypto.randomUUID(),
        enabled: true,
        platform: device.nativeKind === "fcm" ? "android" : "ios",
        lastSeenAt: Date.now(),
      });
    return ctx.db.insert("items", {
      userId,
      type: "note",
      status: "ready",
      title: "A note",
      tags: [],
      searchText: "note",
    });
  });
  const send = async () => {
    const notificationId = await t.run((ctx) =>
      ctx.db.insert("saveReminders", {
        userId,
        itemId,
        kind: "read",
        createdAt: Date.now(),
        deliveryStatus: "pending",
        deliveryNextAttemptAt: Date.now(),
      }),
    );
    await t.action(internal.notificationDelivery.sendReminder, {
      reminderId: notificationId,
    });
    return notificationId;
  };
  const sendShelf = async () => {
    const digestId = await t.run(async (ctx) => {
      await ctx.db.insert("notificationPreferences", {
        userId,
        weeklyShelfEnabled: true,
        nextDigestAt: Date.now() + 7 * 86400000,
        updatedAt: Date.now(),
      });
      return ctx.db.insert("weeklyDigests", {
        userId,
        weekStart: Date.now(),
        createdAt: Date.now(),
        itemIds: [itemId],
        deliveryStatus: "pending",
        deliveryNextAttemptAt: Date.now(),
      });
    });
    await t.action(internal.notificationDelivery.send, { digestId });
    return digestId;
  };
  const row = (notificationId: Id<"saveReminders">) =>
    t.run((ctx) => ctx.db.get(notificationId));
  const enabled = async () =>
    (await t.run((ctx) => ctx.db.query("notificationDevices").collect()))
      .filter((device) => device.enabled)
      .map((device) => device.token);
  const register = (device: Device) =>
    t
      .withIdentity({ subject: `${userId}|session` })
      .mutation(api.notifications.registerDevice, {
        ...device,
        platform: device.nativeKind === "fcm" ? "android" : "ios",
      });
  return { t, itemId, send, sendShelf, row, enabled, register };
}

const fcmDevice = {
  token: "ExponentPushToken[android]",
  nativeToken: "fcm-token",
  nativeKind: "fcm",
} as const;
const apnsDevice = {
  token: "ExponentPushToken[iphone]",
  nativeToken: "a1b2c3",
  nativeKind: "apns",
} as const;
const expoDevice = { token: "ExponentPushToken[old]" };

const unregistered = [
  [
    "APNs 410 Unregistered",
    apnsDevice,
    () =>
      new Response(JSON.stringify({ reason: "Unregistered" }), {
        status: 410,
      }),
  ],
  [
    "FCM UNREGISTERED",
    fcmDevice,
    () =>
      new Response(
        JSON.stringify({
          error: {
            code: 404,
            status: "NOT_FOUND",
            details: [
              {
                "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError",
                errorCode: "UNREGISTERED",
              },
            ],
          },
        }),
        { status: 404 },
      ),
  ],
] as const;

describe("direct push", () => {
  it("sends through Expo only while no credentials are set", async () => {
    stubFetch();
    const { send, row } = await seed([fcmDevice, apnsDevice]);
    const notificationId = await send();
    expect(hosts()).toEqual(["exp.host"]);
    expect(expoTargets()).toEqual([fcmDevice.token, apnsDevice.token]);
    expect((await row(notificationId))?.deliveryRecipients).toMatchObject([
      { state: "receipt" },
      { state: "receipt" },
    ]);
  });

  it("delivers an FCM row straight to FCM and leaves it out of the Expo batch", async () => {
    configureFcm();
    stubFetch();
    const { send, row } = await seed([fcmDevice]);
    const notificationId = await send();
    expect(hosts()).toEqual(["oauth2.googleapis.com", "fcm.googleapis.com"]);
    expect(calls[1].headers.authorization).toBe("Bearer access-1");
    expect(JSON.parse(calls[1].body)).toMatchObject({
      message: {
        token: "fcm-token",
        data: { tag: notificationId, channelId: "save-reminders" },
        android: { priority: "HIGH", ttl: "21600s" },
      },
    });
    expect(await row(notificationId)).toMatchObject({
      deliveryStatus: "complete",
      deliveryRecipients: [
        {
          token: fcmDevice.token,
          state: "delivered",
          ticketId: "projects/p/messages/1",
        },
      ],
    });
  });

  it("still sends the weekly shelf straight to an FCM row", async () => {
    configureFcm();
    stubFetch();
    const { t, sendShelf } = await seed([fcmDevice]);
    const digestId = await sendShelf();
    expect(hosts()).toEqual(["oauth2.googleapis.com", "fcm.googleapis.com"]);
    expect(JSON.parse(calls[1].body)).toMatchObject({
      message: {
        token: "fcm-token",
        data: { tag: digestId, channelId: "weekly-shelf" },
        android: { ttl: "86400s" },
      },
    });
    expect(await t.run((ctx) => ctx.db.get(digestId))).toMatchObject({
      deliveryStatus: "complete",
    });
  });

  it("delivers an APNs row with the bundle topic for its environment", async () => {
    configureApns();
    stubFetch();
    const { send, row, itemId } = await seed([
      apnsDevice,
      {
        ...apnsDevice,
        token: "ExponentPushToken[debug]",
        nativeKind: "apns-sandbox",
      },
    ]);
    const notificationId = await send();
    expect(calls.map(({ url }) => url)).toEqual([
      "https://api.push.apple.com/3/device/a1b2c3",
      "https://api.sandbox.push.apple.com/3/device/a1b2c3",
    ]);
    expect(calls.map(({ headers }) => headers["apns-topic"])).toEqual([
      "app.shelvr.save",
      "app.shelvr.save.preview",
    ]);
    expect(calls[0].headers.authorization).toMatch(/^bearer ey/);
    expect(calls[0].headers["apns-collapse-id"]).toBe(notificationId);
    expect(JSON.parse(calls[0].body)).toMatchObject({
      aps: { sound: "default" },
      url: `/item/${itemId}`,
      kind: "read_reminder",
      notificationId: notificationId,
    });
    expect((await row(notificationId))?.deliveryRecipients).toMatchObject([
      { state: "delivered", ticketId: "apns-1" },
      { state: "delivered", ticketId: "apns-1" },
    ]);
  });

  it("sends a kind without credentials through Expo in the same pass", async () => {
    configureFcm();
    stubFetch();
    const { send, row } = await seed([fcmDevice, apnsDevice, expoDevice]);
    const notificationId = await send();
    expect(hosts()).toEqual([
      "oauth2.googleapis.com",
      "fcm.googleapis.com",
      "exp.host",
    ]);
    expect(expoTargets()).toEqual([apnsDevice.token, expoDevice.token]);
    expect((await row(notificationId))?.deliveryRecipients).toMatchObject([
      { state: "delivered" },
      { state: "receipt" },
      { state: "receipt" },
    ]);
  });

  it("sends direct and Expo recipients of one notification in one pass", async () => {
    configureApns();
    configureFcm();
    stubFetch();
    const { send, row } = await seed([fcmDevice, apnsDevice, expoDevice]);
    const notificationId = await send();
    expect(hosts().sort()).toEqual(
      [
        "api.push.apple.com",
        "exp.host",
        "fcm.googleapis.com",
        "oauth2.googleapis.com",
      ].sort(),
    );
    expect(expoTargets()).toEqual([expoDevice.token]);
    expect((await row(notificationId))?.deliveryRecipients).toMatchObject([
      { state: "delivered" },
      { state: "delivered" },
      { state: "receipt" },
    ]);
  });

  it.each(unregistered)(
    "disables the device on %s",
    async (_, device, answer) => {
      configureApns();
      configureFcm();
      stubFetch({ apns: answer, fcm: answer });
      const { send, row, enabled } = await seed([device, expoDevice]);
      const notificationId = await send();
      expect(expoTargets()).toEqual([expoDevice.token]);
      expect(
        (await row(notificationId))?.deliveryRecipients?.[0],
      ).toMatchObject({
        state: "failed",
        error: "DeviceNotRegistered",
      });
      expect(await enabled()).toEqual([expoDevice.token]);
    },
  );

  it.each(unregistered)(
    "keeps a phone that registered a new native token before %s for the old one",
    async (_, device, answer) => {
      configureApns();
      configureFcm();
      const answerLate = async () => {
        await register({ ...device, nativeToken: "new-native-token" });
        return answer();
      };
      stubFetch({ apns: answerLate, fcm: answerLate });
      const { send, row, enabled, register } = await seed([device]);
      const notificationId = await send();
      expect(await row(notificationId)).toMatchObject({
        deliveryStatus: "failed",
        deliveryRecipients: [{ error: "DeviceNotRegistered" }],
      });
      expect(await enabled()).toEqual([device.token]);
    },
  );

  it("keeps a phone whose native token changed while a shelf was refused", async () => {
    configureFcm();
    stubFetch({
      fcm: async () => {
        await register({ ...fcmDevice, nativeToken: "new-native-token" });
        return unregistered[1][2]();
      },
    });
    const { sendShelf, enabled, register } = await seed([fcmDevice]);
    await sendShelf();
    expect(await enabled()).toEqual([fcmDevice.token]);
  });

  it("keeps a phone that registered without a native token before the refusal", async () => {
    configureApns();
    stubFetch({
      apns: async () => {
        await register(expoOnly);
        return unregistered[0][2]();
      },
    });
    const expoOnly = { token: apnsDevice.token };
    const { send, enabled, register } = await seed([apnsDevice]);
    await send();
    expect(await enabled()).toEqual([apnsDevice.token]);
  });

  it("disables a device Expo refuses even when its native token changed", async () => {
    stubFetch({
      expo: async () => {
        await register({ ...apnsDevice, nativeToken: "new-native-token" });
        return Response.json({
          data: [
            { status: "error", details: { error: "DeviceNotRegistered" } },
          ],
        });
      },
    });
    const { send, enabled, register } = await seed([apnsDevice]);
    await send();
    expect(await enabled()).toEqual([]);
  });

  it("disables a refused device for a send that started before direct rejections were reported", async () => {
    const { t, itemId, enabled } = await seed([apnsDevice]);
    const reminderId = await t.run(async (ctx) =>
      ctx.db.insert("saveReminders", {
        userId: (await ctx.db.get(itemId))!.userId,
        itemId,
        kind: "read",
        createdAt: Date.now(),
        deliveryStatus: "pending",
        deliveryAttempts: 1,
      }),
    );
    await t.mutation(internal.notificationDelivery.finishReminder, {
      reminderId,
      attempt: 1,
      recipients: [
        {
          token: apnsDevice.token,
          state: "failed",
          error: "DeviceNotRegistered",
        },
      ],
    });
    expect(await enabled()).toEqual([]);
  });

  it.each([
    [apnsDevice, 400, { reason: "BadDeviceToken" }, "BadDeviceToken"],
    [
      apnsDevice,
      403,
      { reason: "InvalidProviderToken" },
      "InvalidProviderToken",
    ],
    [apnsDevice, 429, { reason: "TooManyRequests" }, "TooManyRequests"],
    [apnsDevice, 500, { reason: "InternalServerError" }, "InternalServerError"],
    [
      fcmDevice,
      400,
      { error: { status: "INVALID_ARGUMENT" } },
      "INVALID_ARGUMENT",
    ],
    [
      fcmDevice,
      403,
      { error: { details: [{ errorCode: "SENDER_ID_MISMATCH" }] } },
      "SENDER_ID_MISMATCH",
    ],
    [fcmDevice, 429, { error: { status: "QUOTA_EXCEEDED" } }, "QUOTA_EXCEEDED"],
    [fcmDevice, 503, { error: { status: "UNAVAILABLE" } }, "UNAVAILABLE"],
  ] as const)(
    "falls back to Expo in the same pass when %s answers %s",
    async (device, status, body, reason) => {
      configureApns();
      configureFcm();
      const answer = () => new Response(JSON.stringify(body), { status });
      stubFetch({ apns: answer, fcm: answer });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const { send, row, enabled } = await seed([device]);
      const notificationId = await send();
      expect(expoTargets()).toEqual([device.token]);
      expect((await row(notificationId))?.deliveryRecipients).toMatchObject([
        { state: "receipt", ticketId: `ticket-${device.token}` },
      ]);
      expect(await enabled()).toEqual([device.token]);
      expect(JSON.parse(String(warn.mock.calls[0][0]))).toMatchObject({
        event: "direct_push_fallback",
        kind: device.nativeKind,
        status,
        reason,
      });
    },
  );

  it("keeps a timed-out send pending for the retry and skips Expo", async () => {
    configureApns();
    stubFetch({
      apns: () => {
        throw new DOMException("The operation timed out.", "TimeoutError");
      },
    });
    const { send, row } = await seed([apnsDevice]);
    const notificationId = await send();
    expect(expoTargets()).toEqual([]);
    expect(await row(notificationId)).toMatchObject({
      deliveryStatus: "pending",
      deliveryRecipients: [{ state: "pending", error: "direct_push_timeout" }],
    });
  });

  it("sends through Expo when the direct request fails without a response", async () => {
    configureFcm();
    stubFetch({
      fcm: () => {
        throw new TypeError("fetch failed");
      },
    });
    const { send, row } = await seed([fcmDevice]);
    const notificationId = await send();
    expect(expoTargets()).toEqual([fcmDevice.token]);
    expect((await row(notificationId))?.deliveryRecipients).toMatchObject([
      { state: "receipt" },
    ]);
  });

  it.each([
    [
      "an FCM account that is not JSON",
      () => vi.stubEnv("FCM_SERVICE_ACCOUNT", "{not json"),
    ],
    [
      "an FCM account without its key",
      () =>
        vi.stubEnv(
          "FCM_SERVICE_ACCOUNT",
          JSON.stringify({ project_id: "p", client_email: "e" }),
        ),
    ],
    ["an APNs key id alone", () => vi.stubEnv("APNS_KEY_ID", "APNSKEY1")],
  ])("sends through Expo with %s", async (_, configure) => {
    configure();
    stubFetch();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { send } = await seed([fcmDevice, apnsDevice]);
    await send();
    expect(hosts()).toEqual(["exp.host"]);
    expect(
      warn.mock.calls.filter(([line]) =>
        String(line).includes("direct_push_credentials_malformed"),
      ),
    ).toHaveLength(1);
  });

  it("sends through Expo when the APNs key does not import", async () => {
    vi.stubEnv("APNS_KEY_ID", "APNSKEY1");
    vi.stubEnv("APNS_TEAM_ID", "TEAM123456");
    vi.stubEnv("APNS_PRIVATE_KEY", "-----BEGIN PRIVATE KEY-----\nAAAA\n");
    stubFetch();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { send } = await seed([apnsDevice]);
    await send();
    expect(hosts()).toEqual(["exp.host"]);
  });

  it("reuses provider tokens across sends and mints again after expiry or a key change", async () => {
    configureApns();
    configureFcm();
    stubFetch();
    const { t, send } = await seed([fcmDevice, apnsDevice]);
    const apnsAuth = () =>
      calls
        .filter(({ url }) => new URL(url).hostname === "api.push.apple.com")
        .map(({ headers }) => headers.authorization);
    const fcmAuth = () =>
      calls
        .filter(({ url }) => new URL(url).hostname === "fcm.googleapis.com")
        .map(({ headers }) => headers.authorization);
    await send();
    await send();
    expect(
      hosts().filter((host) => host === "oauth2.googleapis.com"),
    ).toHaveLength(1);
    expect(new Set(apnsAuth()).size).toBe(1);
    expect(fcmAuth()).toEqual(["Bearer access-1", "Bearer access-1"]);

    vi.advanceTimersByTime(56 * 60 * 1000);
    await send();
    expect(new Set(apnsAuth()).size).toBe(2);
    expect(fcmAuth().at(-1)).toBe("Bearer access-2");

    configureApns("APNSKEY2");
    await send();
    const header = JSON.parse(
      atob(apnsAuth().at(-1)!.split(" ")[1].split(".")[0]),
    );
    expect(header).toEqual({ alg: "ES256", kid: "APNSKEY2" });
    expect(new Set(apnsAuth()).size).toBe(3);
    expect(
      await t.run((ctx) => ctx.db.query("pushProviderTokens").collect()),
    ).toHaveLength(2);
  });
});

describe("direct push payloads", () => {
  const notificationId = "jd7f3k2m9x8q1w4e5r6t7y8u9i0o1p2a";
  const registrationId = "6F1C2B3A-4D5E-8F60-9A1B-2C3D4E5F6A7B";
  const message: PushMessage = {
    title: "3 saves are waiting",
    body: "Open your weekly shelf",
    data: {
      url: `/digest/${notificationId}`,
      kind: "weekly_shelf",
      notificationId,
    },
    sound: "default",
    channelId: "weekly-shelf",
  };

  it("builds the pinned APNs request", () => {
    expect(
      apnsRequest(
        { nativeToken: "a1b2c3d4e5f6", nativeKind: "apns", registrationId },
        message,
        notificationId,
        Date.UTC(2026, 0, 2),
      ),
    ).toEqual(apnsFixture);
  });

  it("builds the pinned FCM message", () => {
    expect(
      fcmRequest(
        "shelvr-test",
        { nativeToken: "fcm-token-1", nativeKind: "fcm", registrationId },
        message,
        notificationId,
        24 * 60 * 60 * 1000,
      ),
    ).toEqual(fcmFixture);
  });
});
