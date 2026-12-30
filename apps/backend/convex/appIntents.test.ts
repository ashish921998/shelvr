// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TestConvexForDataModel } from "convex-test";
import {
  newConvexTest,
  seedNotes,
  setTestConsent,
  signedInUser,
} from "./test.setup";

import { api, internal } from "./_generated/api";
import type { DataModel, Id } from "./_generated/dataModel";
import { MAX_CAPTURE_TOKENS_PER_USER } from "./appIntents";
import { sha256Hex } from "./model/captureTokens";
import { rateLimiter } from "./model/rateLimiter";
import { DELETE_BATCH } from "./users";

type TestCtx = TestConvexForDataModel<DataModel>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
});

const OP = "siri:11111111-1111-4111-8111-111111111111";
const OP_2 = "siri:22222222-2222-4222-8222-222222222222";

describe("bounded upload endpoint", () => {
  it("supports the upload URL contract for browser clients", async () => {
    const { t } = await setup();
    const preflight = await t.fetch("/image-upload", { method: "OPTIONS" });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-methods")).toBe("POST");
    const rejected = await t.fetch("/image-upload", { method: "POST" });
    expect(rejected.headers.get("access-control-allow-origin")).toBe("*");
  });
  it("records a successful upload before returning, and retries reuse its storage id", async () => {
    const { t } = await setup();
    const began = await t.mutation(api.items.beginImageImport, {
      operationId: OP,
    });
    if (began.kind !== "upload") throw new Error("Expected upload");
    const path =
      new URL(began.uploadUrl).pathname + new URL(began.uploadUrl).search;
    const uploaded = await t.fetch(path, {
      method: "POST",
      body: new Uint8Array([1, 2, 3]),
      headers: { "content-type": "image/jpeg" },
    });
    expect(uploaded.status).toBe(200);
    const result = await uploaded.json();
    const op = await t.query(api.items.getImportOperation, { operationId: OP });
    expect(op?.storageId).toBe(result.storageId);
    const retry = await t.fetch(path, {
      method: "POST",
      body: new Uint8Array([4]),
    });
    expect(await retry.json()).toEqual(result);
    const oversizedRetry = await t.fetch(path, {
      method: "POST",
      body: new Uint8Array([4]),
      headers: { "content-length": "20000000" },
    });
    expect(await oversizedRetry.json()).toEqual(result);
    expect(oversizedRetry.status).toBe(200);
    let canceled = false;
    const streamedRetry = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([5]));
        controller.close();
      },
      cancel() {
        canceled = true;
      },
    });
    const received = await t.fetch(path, {
      method: "POST",
      body: streamedRetry,
      duplex: "half",
    } as RequestInit);
    expect(await received.json()).toEqual(result);
    expect(canceled).toBe(false);
  });

  it("rejects invalid capabilities and oversized bodies before storing", async () => {
    const { t } = await setup();
    expect(
      (
        await t.fetch("/image-upload?token=invalid", {
          method: "POST",
          body: "abc",
        })
      ).status,
    ).toBe(401);
    const began = await t.mutation(api.items.beginImageImport, {
      operationId: OP,
    });
    if (began.kind !== "upload") throw new Error("Expected upload");
    const url = new URL(began.uploadUrl);
    const path = url.pathname + url.search;
    expect(
      (
        await t.fetch(path, {
          method: "POST",
          body: "abc",
          headers: { "content-length": "20000000" },
        })
      ).status,
    ).toBe(413);
    expect((await t.fetch(path, { method: "POST", body: "" })).status).toBe(
      422,
    );
    expect(
      await t.run((ctx) => ctx.db.system.query("_storage").collect()),
    ).toEqual([]);
    expect((await t.fetch(path, { method: "POST", body: "abc" })).status).toBe(
      200,
    );
  });

  it("allows only one active receiver and reclaims a losing claim's blob", async () => {
    const { t } = await setup();
    const began = await t.mutation(api.items.beginImageImport, {
      operationId: OP,
    });
    if (began.kind !== "upload") throw new Error("Expected upload");
    const tokenHash = await sha256Hex(
      new URL(began.uploadUrl).searchParams.get("token")!,
    );
    const claim = await t.mutation(internal.items.claimImageUpload, {
      tokenHash,
    });
    expect(
      await t.mutation(internal.items.claimImageUpload, { tokenHash }),
    ).toEqual({ kind: "busy" });
    if (claim.kind !== "accept") throw new Error("Expected claim");
    const storageId = await t.run((ctx) =>
      ctx.storage.store(new Blob(["loser"])),
    );
    expect(
      await t.mutation(internal.items.finishImageUpload, {
        operationId: claim.operationId,
        claimTime: claim.claimTime - 1,
        storageId,
      }),
    ).toBe(false);
    expect(
      await t.run((ctx) => ctx.db.system.get("_storage", storageId)),
    ).toBeNull();
  });

  it("rejects an invalid capture token before parsing malformed JSON", async () => {
    const { t } = await setup();
    expect(
      (
        await t.fetch("/app-intents/capture", {
          method: "POST",
          body: "not-json",
          headers: { authorization: "Bearer invalid" },
        })
      ).status,
    ).toBe(401);
  });
});

async function setup(options: { pro?: boolean } = {}) {
  const base = newConvexTest();
  const { userId, t } = await signedInUser(base, {
    pro: options.pro !== false,
  });
  const token = await t.action(api.appIntents.issueCaptureToken, {});
  return { base, t, userId, token };
}

function post(
  t: TestCtx,
  path: string,
  body: unknown,
  token?: string,
): Promise<Response> {
  return t.fetch(path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
  });
}

async function scheduledProcessRuns(t: TestCtx) {
  const jobs = await t.run((ctx) =>
    ctx.db.system.query("_scheduled_functions").collect(),
  );
  return jobs.filter((job) => job.name === "ai:processItem");
}

describe("capture tokens", () => {
  it("stores only the token's hash", async () => {
    const { t, userId, token } = await setup();
    const rows = await t.run((ctx) => ctx.db.query("captureTokens").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0].userId).toBe(userId);
    expect(rows[0].tokenHash).toBe(await sha256Hex(token));
    expect(rows[0].tokenHash).not.toContain(token);
  });

  it("keeps only the newest tokens per user", async () => {
    const { t } = await setup();
    const tokens: string[] = [];
    for (let i = 0; i < MAX_CAPTURE_TOKENS_PER_USER + 2; i++) {
      tokens.push(await t.action(api.appIntents.issueCaptureToken, {}));
    }
    const rows = await t.run((ctx) => ctx.db.query("captureTokens").collect());
    expect(rows).toHaveLength(MAX_CAPTURE_TOKENS_PER_USER);
    const oldest = await post(
      t,
      "/app-intents/capture",
      { operationId: OP, kind: "note", text: "hi" },
      tokens[0],
    );
    expect(oldest.status).toBe(401);
  });

  it("stops capturing once revoked", async () => {
    const { t, token } = await setup();
    await t.mutation(api.appIntents.revokeCaptureToken, { token });
    const response = await post(
      t,
      "/app-intents/capture",
      { operationId: OP, kind: "note", text: "hi" },
      token,
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
  });

  it("never revokes another user's token", async () => {
    const { base, t: owner, token } = await setup();
    const { t: other } = await signedInUser(base);
    await other.mutation(api.appIntents.revokeCaptureToken, { token });
    const response = await post(
      owner,
      "/app-intents/capture",
      { operationId: OP, kind: "note", text: "still mine" },
      token,
    );
    expect(response.status).toBe(200);
  });
});

describe("POST /app-intents/revoke", () => {
  it("revokes only the presented device token without an account session", async () => {
    const { base, t, token } = await setup();
    const sibling = await t.action(api.appIntents.issueCaptureToken, {});
    const other = await signedInUser(base, { pro: true });
    const foreign = await other.t.action(api.appIntents.issueCaptureToken, {});
    const revoke = (bearer?: string) =>
      post(base, "/app-intents/revoke", { token: foreign }, bearer);
    expect((await revoke()).status).toBe(401);
    expect((await revoke("malformed")).status).toBe(401);
    expect((await revoke("0".repeat(64))).status).toBe(204);
    expect((await revoke(token)).status).toBe(204);
    expect((await revoke(token)).status).toBe(204);
    const hashes = await base.run(async (ctx) =>
      (await ctx.db.query("captureTokens").collect()).map(
        (row) => row.tokenHash,
      ),
    );
    expect(hashes.sort()).toEqual(
      (await Promise.all([sha256Hex(sibling), sha256Hex(foreign)])).sort(),
    );
  });
});

describe("POST /app-intents/capture", () => {
  it("rejects a missing or unknown token", async () => {
    const { t } = await setup();
    const body = { operationId: OP, kind: "note", text: "hi" };
    expect((await post(t, "/app-intents/capture", body)).status).toBe(401);
    expect(
      (await post(t, "/app-intents/capture", body, "not-a-real-token")).status,
    ).toBe(401);
    const items = await t.run((ctx) => ctx.db.query("items").collect());
    expect(items).toHaveLength(0);
  });

  it("saves a link for the token's user, once per operation", async () => {
    const { t, userId, token } = await setup();
    const body = {
      operationId: OP,
      kind: "link",
      url: "https://example.com/recipe",
    };
    const first = await post(t, "/app-intents/capture", body, token);
    expect(first.status).toBe(200);
    const { itemId } = (await first.json()) as { itemId: Id<"items"> };

    const retry = await post(t, "/app-intents/capture", body, token);
    expect(await retry.json()).toEqual({ itemId });

    const items = await t.run((ctx) => ctx.db.query("items").collect());
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      _id: itemId,
      userId,
      type: "link",
      url: "https://example.com/recipe",
      status: "processing",
    });
    expect(await scheduledProcessRuns(t)).toHaveLength(1);
  });

  it("refuses without Pro, like the share sheet", async () => {
    const { t, token } = await setup({ pro: false });
    const response = await post(
      t,
      "/app-intents/capture",
      { operationId: OP, kind: "note", text: "a thought" },
      token,
    );
    expect(response.status).toBe(402);
    expect(await response.json()).toEqual({ error: "pro_required" });
    const items = await t.run((ctx) => ctx.db.query("items").collect());
    expect(items).toHaveLength(0);
  });

  it("files a note into the user's own space and ignores a foreign one", async () => {
    const { t, userId, token } = await setup();
    const [mine, theirs] = await t.run(async (ctx) => {
      const otherId = await ctx.db.insert("users", {});
      return [
        await ctx.db.insert("spaces", { userId, name: "Trips" }),
        await ctx.db.insert("spaces", { userId: otherId, name: "Theirs" }),
      ];
    });

    const filed = await post(
      t,
      "/app-intents/capture",
      { operationId: OP, kind: "note", text: "ramen on 5th", spaceId: mine },
      token,
    );
    const stray = await post(
      t,
      "/app-intents/capture",
      {
        operationId: OP_2,
        kind: "note",
        text: "not theirs",
        spaceId: theirs,
      },
      token,
    );
    expect(filed.status).toBe(200);
    expect(stray.status).toBe(200);

    const memberships = await t.run((ctx) =>
      ctx.db.query("spaceItems").collect(),
    );
    expect(memberships).toHaveLength(1);
    expect(memberships[0]).toMatchObject({ spaceId: mine, status: "saved" });
  });

  it("remains idempotent when a queued Siri link's folder disappeared", async () => {
    const { t, userId, token } = await setup();
    const spaceId = await t.run(async (ctx) => {
      const folder = await ctx.db.insert("spaces", { userId, name: "Removed" });
      await ctx.db.delete(folder);
      return folder;
    });
    const body = {
      kind: "link",
      url: "https://example.com",
      operationId: OP,
      spaceId,
    };
    const first = await post(t, "/app-intents/capture", body, token);
    const retry = await post(t, "/app-intents/capture", body, token);
    expect(first.status).toBe(200);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual(await first.json());
    expect(
      await t.run((ctx) => ctx.db.query("spaceItems").collect()),
    ).toHaveLength(0);
  });

  it("refuses a link the URL policy rejects instead of failing", async () => {
    const { t, token } = await setup();
    const response = await post(
      t,
      "/app-intents/capture",
      {
        operationId: OP,
        kind: "link",
        url: `https://example.com/${"a".repeat(3000)}`,
      },
      token,
    );
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "invalid_url" });
    const items = await t.run((ctx) => ctx.db.query("items").collect());
    expect(items).toHaveLength(0);
  });

  it("rejects malformed bodies", async () => {
    const { t, token } = await setup();
    for (const body of [
      null,
      [],
      { kind: "note", text: "no operation" },
      { operationId: OP, kind: "video", text: "x" },
      { operationId: OP, kind: "note", text: "   " },
      { operationId: OP, kind: "link" },
      { operationId: OP, kind: "note", text: "x", spaceId: 42 },
    ]) {
      const response = await post(t, "/app-intents/capture", body, token);
      expect(response.status).toBe(400);
    }
  });
});

describe("image capture", () => {
  async function upload(t: TestCtx): Promise<Id<"_storage">> {
    return await t.run((ctx) =>
      ctx.storage.store(
        new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])], {
          type: "image/png",
        }),
      ),
    );
  }

  it("begins, finishes, and classifies with Siri's context", async () => {
    const { t, userId, token } = await setup();
    const begin = await post(
      t,
      "/app-intents/image/begin",
      { operationId: OP },
      token,
    );
    expect(begin.status).toBe(200);
    expect(await begin.json()).toHaveProperty("uploadUrl");

    const storageId = await upload(t);
    const finish = await post(
      t,
      "/app-intents/image/finish",
      {
        operationId: OP,
        storageId,
        aspectRatio: 0.5,
        context: "Siri: save this\n\nText in the image:\nMiso ramen",
      },
      token,
    );
    expect(finish.status).toBe(200);
    const { itemId } = (await finish.json()) as { itemId: Id<"items"> };

    const item = await t.run((ctx) => ctx.db.get(itemId));
    expect(item).toMatchObject({
      userId,
      type: "image",
      storageId,
      aspectRatio: 0.5,
    });
    const runs = await scheduledProcessRuns(t);
    expect(runs).toHaveLength(1);
    expect(runs[0].args[0]).toMatchObject({
      itemId,
      captureContext: "Siri: save this\n\nText in the image:\nMiso ramen",
    });

    const again = await post(
      t,
      "/app-intents/image/begin",
      { operationId: OP },
      token,
    );
    expect(await again.json()).toEqual({ itemId });
  });

  it("does not send a sticker's context to the classifier", async () => {
    const { t, token } = await setup();
    await post(t, "/app-intents/image/begin", { operationId: OP }, token);
    const storageId = await upload(t);
    const finish = await post(
      t,
      "/app-intents/image/finish",
      { operationId: OP, storageId, isSticker: true, context: "the chair" },
      token,
    );
    expect(finish.status).toBe(200);
    const runs = await scheduledProcessRuns(t);
    expect(runs[0].args[0].captureContext).toBeUndefined();
  });

  it("refuses to begin without Pro", async () => {
    const { t, token } = await setup({ pro: false });
    const begin = await post(
      t,
      "/app-intents/image/begin",
      { operationId: OP },
      token,
    );
    expect(begin.status).toBe(402);
  });

  it("rejects an empty upload with its save error code", async () => {
    const { t, token } = await setup();
    await post(t, "/app-intents/image/begin", { operationId: OP }, token);
    const storageId = await t.run((ctx) =>
      ctx.storage.store(new Blob([], { type: "image/png" })),
    );
    const finish = await post(
      t,
      "/app-intents/image/finish",
      { operationId: OP, storageId },
      token,
    );
    expect(finish.status).toBe(422);
    expect(await finish.json()).toEqual({ error: "image_empty" });
  });
});

describe("account deletion", () => {
  it("deletes the user's capture tokens", async () => {
    const { t, token } = await setup();
    await t.mutation(api.users.deleteCurrentUserAccount, {});
    const rows = await t.run((ctx) => ctx.db.query("captureTokens").collect());
    expect(rows).toHaveLength(0);
    const response = await post(
      t,
      "/app-intents/capture",
      { operationId: OP, kind: "note", text: "hi" },
      token,
    );
    expect(response.status).toBe(401);
  });

  async function leaveMidDeletion(t: TestCtx, userId: Id<"users">) {
    await seedNotes(t, userId, DELETE_BATCH + 1);
    await t.mutation(api.users.deleteCurrentUserAccount, {});
    expect(await t.run((ctx) => ctx.db.get(userId))).toMatchObject({
      deleting: true,
    });
  }

  it("rejects issuing a token once the account is gone", async () => {
    const { t } = await setup();
    await t.mutation(api.users.deleteCurrentUserAccount, {});
    await expect(
      t.action(api.appIntents.issueCaptureToken, {}),
    ).rejects.toThrow(/Not authenticated/);
    expect(
      await t.run((ctx) => ctx.db.query("captureTokens").collect()),
    ).toEqual([]);
  });

  it("refuses direct persistence for a missing or deleting owner", async () => {
    const { base, t, userId } = await setup();
    await leaveMidDeletion(t, userId);
    await expect(
      t.mutation(internal.appIntents.storeCaptureToken, {
        tokenHash: await sha256Hex("deleting-owner"),
      }),
    ).rejects.toThrow(/Not authenticated/);

    await base.run((ctx) => ctx.db.delete(userId));
    await expect(
      t.mutation(internal.appIntents.storeCaptureToken, {
        tokenHash: await sha256Hex("missing-owner"),
      }),
    ).rejects.toThrow(/Not authenticated/);

    expect(
      await base.run((ctx) => ctx.db.query("captureTokens").collect()),
    ).toEqual([]);
  });

  it("rejects a residual token for a deleting or missing owner before marking it used", async () => {
    const { base, t, userId, token } = await setup();
    const rowId = await base.run(
      async (ctx) => (await ctx.db.query("captureTokens").first())!._id,
    );
    await base.run((ctx) => ctx.db.patch(userId, { deleting: true }));
    const body = { operationId: OP, kind: "note", text: "hi" };
    expect((await post(t, "/app-intents/capture", body, token)).status).toBe(
      401,
    );
    expect(await base.run((ctx) => ctx.db.get(rowId))).not.toHaveProperty(
      "lastUsedAt",
    );

    await base.run((ctx) => ctx.db.delete(userId));
    expect((await post(t, "/app-intents/capture", body, token)).status).toBe(
      401,
    );
    expect(await base.run((ctx) => ctx.db.get(rowId))).not.toHaveProperty(
      "lastUsedAt",
    );
    expect(await base.run((ctx) => ctx.db.query("items").collect())).toEqual(
      [],
    );
  });
});

describe("share extension credentials", () => {
  const operationId = OP.replace("siri:", "share:");
  const link = {
    operationId,
    kind: "link",
    url: "https://www.instagram.com/reel/example/",
  };

  async function shareSetup(pro = true) {
    const base = newConvexTest();
    const account = await signedInUser(base, { pro, session: true });
    const token = await account.t.action(api.appIntents.issueShareToken, {});
    return { ...account, base, token };
  }

  it("saves and reads progress without a JWT and retries the same operation once", async () => {
    const { base, token, userId } = await shareSetup();
    expect((await post(base, "/share/link", link, token)).status).toBe(200);
    expect((await post(base, "/share/link", link, token)).status).toBe(200);
    const items = await base.run((ctx) => ctx.db.query("items").collect());
    expect(items).toHaveLength(1);
    expect(items[0].userId).toBe(userId);
    expect(await scheduledProcessRuns(base)).toHaveLength(1);
    expect(
      await (
        await post(base, "/share/progress", { operationId }, token)
      ).json(),
    ).toEqual({ status: "processing" });
    await base.run((ctx) =>
      ctx.db.patch(items[0]._id, {
        status: "ready",
        cities: ["Paris"],
        places: ["Park"],
      }),
    );
    expect(
      await (
        await post(base, "/share/progress", { operationId }, token)
      ).json(),
    ).toEqual({ status: "ready", cities: ["Paris"], places: ["Park"] });
    await base.run((ctx) =>
      ctx.db.patch(items[0]._id, { places: [], enrichment: "partial" }),
    );
    expect(
      await (
        await post(base, "/share/progress", { operationId }, token)
      ).json(),
    ).toEqual({
      status: "ready",
      cities: ["Paris"],
      places: [],
      partial: true,
    });
    await base.run((ctx) => setTestConsent(ctx, userId, "declined"));
    expect(
      await (
        await post(base, "/share/progress", { operationId }, token)
      ).json(),
    ).toEqual({
      status: "ready",
      cities: ["Paris"],
      places: [],
      partial: true,
    });
    await base.run((ctx) => ctx.db.patch(items[0]._id, { places: undefined }));
    expect(
      await (
        await post(base, "/share/progress", { operationId }, token)
      ).json(),
    ).toEqual({
      status: "ready",
      cities: ["Paris"],
      partial: true,
      placesSkipped: true,
    });
    const other = await signedInUser(base, { session: true, pro: true });
    const foreign = await other.t.action(api.appIntents.issueShareToken, {});
    expect(
      (await post(base, "/share/progress", { operationId }, foreign)).status,
    ).toBe(404);
    const session = await base.run((ctx) =>
      ctx.db.insert("authSessions", {
        userId,
        expirationTime: Date.now() + 60000,
      }),
    );
    const replacement = await base
      .withIdentity({ subject: `${userId}|${session}` })
      .action(api.appIntents.issueShareToken, {});
    expect(
      (await post(base, "/share/progress", { operationId }, replacement))
        .status,
    ).toBe(404);
    expect(
      (await post(base, "/share/progress", { operationId }, token)).status,
    ).toBe(200);
  });

  it("reads the current preview without loading the share operation twice", async () => {
    const { base, token, userId } = await shareSetup();
    expect((await post(base, "/share/link", link, token)).status).toBe(200);
    const item = await base.run((ctx) => ctx.db.query("items").unique());
    if (!item?.processingRunId) throw new Error("Missing processing run");
    const args = { operationId, tokenHash: await sha256Hex(token) };
    const progress = () =>
      base.run((ctx) =>
        ctx.runMutation(internal.appIntents.sharedLinkProgress, args, {
          transactionLimits: { documentsRead: 7 },
        }),
      );
    await base.mutation(internal.items.previewSharePlaces, {
      itemId: item._id,
      runId: item.processingRunId,
      names: ["Park"],
    });
    expect(await progress()).toEqual({
      status: "processing",
      previewNames: ["Park"],
    });
    await base.run((ctx) => setTestConsent(ctx, userId, "declined"));
    expect(await progress()).toEqual({ status: "processing" });
    await base.run(async (ctx) => {
      await setTestConsent(ctx, userId, "granted");
      await ctx.db.patch(item._id, { processingRunId: "next-run" });
    });
    expect(await progress()).toEqual({ status: "processing" });
  });

  it("keeps progress on the issuing session when the foreground inbox wins the race", async () => {
    const { base, t, token } = await shareSetup();
    await t.mutation(api.items.createLinkItem, {
      url: link.url,
      operationId,
      saveSource: "share_extension",
    });
    expect((await post(base, "/share/link", link, token)).status).toBe(200);
    expect(
      (await post(base, "/share/progress", { operationId }, token)).status,
    ).toBe(200);
    expect(await scheduledProcessRuns(base)).toHaveLength(1);
    const manual = OP_2.replace("siri:", "share:");
    await t.mutation(api.items.createLinkItem, {
      url: link.url,
      operationId: manual,
      saveSource: "manual_link",
    });
    expect(
      (await post(base, "/share/progress", { operationId: manual }, token))
        .status,
    ).toBe(404);
  });

  it("limits rejected share bodies and progress polls separately per account", async () => {
    const { base, token, userId } = await shareSetup();
    await base.run((ctx) =>
      rateLimiter.limit(ctx, "captureBody", { key: userId, count: 59 }),
    );
    expect((await post(base, "/share/link", {}, token)).status).toBe(400);
    expect((await post(base, "/share/link", link, token)).status).toBe(429);
    expect(
      (await post(base, "/share/progress", { operationId }, token)).status,
    ).toBe(404);
    await base.run((ctx) =>
      rateLimiter.limit(ctx, "shareProgress", { key: userId, count: 79 }),
    );
    expect(
      (await post(base, "/share/progress", { operationId }, token)).status,
    ).toBe(429);
    const other = await signedInUser(base, { session: true, pro: true });
    const otherToken = await other.t.action(api.appIntents.issueShareToken, {});
    expect((await post(base, "/share/link", link, otherToken)).status).toBe(
      200,
    );
  });

  it("isolates Siri, rejects unrelated links, and preserves save limits", async () => {
    const { base, t, token } = await shareSetup(false);
    const siri = await t.action(api.appIntents.issueCaptureToken, {});
    expect((await post(base, "/share/link", link, siri)).status).toBe(401);
    expect((await post(base, "/app-intents/capture", link, token)).status).toBe(
      401,
    );
    expect(
      (await post(base, "/app-intents/image/begin", { operationId }, token))
        .status,
    ).toBe(401);
    expect(
      (
        await post(
          base,
          "/share/link",
          { ...link, url: "https://tiktok.com.example.org" },
          token,
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await post(
          base,
          "/share/link",
          { ...link, kind: "note", text: "note" },
          token,
        )
      ).status,
    ).toBe(400);
    expect((await post(base, "/share/link", link, token)).status).toBe(402);
  });

  it.each(["rotate", "revoke", "signOut", "expiry", "deletion"])(
    "rejects saves and reads after %s",
    async (reason) => {
      const { base, t, userId, sessionId, token } = await shareSetup();
      if (!sessionId) throw new Error("Missing session");
      expect((await post(base, "/share/link", link, token)).status).toBe(200);
      const progress = { operationId, tokenHash: await sha256Hex(token) };
      expect(
        await base.mutation(internal.appIntents.sharedLinkProgress, progress),
      ).not.toBeNull();
      switch (reason) {
        case "rotate":
          await t.action(api.appIntents.issueShareToken, {});
          break;
        case "revoke":
          await post(base, "/app-intents/revoke", {}, token);
          break;
        case "signOut":
          await base.run((ctx) => ctx.db.delete(sessionId));
          break;
        case "expiry":
          await base.run((ctx) =>
            ctx.db.patch(sessionId, { expirationTime: Date.now() - 1 }),
          );
          break;
        case "deletion":
          await base.run((ctx) => ctx.db.patch(userId, { deleting: true }));
          break;
      }
      expect(
        await base.mutation(internal.appIntents.sharedLinkProgress, progress),
      ).toBeNull();
      expect((await post(base, "/share/link", link, token)).status).toBe(401);
      expect(
        (await post(base, "/share/progress", { operationId }, token)).status,
      ).toBe(404);
    },
  );
});
