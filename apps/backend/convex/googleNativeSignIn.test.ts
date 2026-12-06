// @vitest-environment edge-runtime
import { exportJWK, exportPKCS8, generateKeyPair, SignJWT } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "./_generated/api";
import { sha256Hex } from "./model/captureTokens";
import { newConvexTest } from "./test.setup";

const safeFetch = vi.hoisted(() => vi.fn());

vi.mock("./model/safeFetch", async (original) => ({
  ...(await original<typeof import("./model/safeFetch")>()),
  safeFetch,
}));

const NONCE = "raw-nonce";
const SUB = "108012345678901234567";
const AUDIENCE = "ios-client.apps.googleusercontent.com";

let googleKey: CryptoKey;
let strangerKey: CryptoKey;

async function idToken(
  claims: Record<string, unknown> = {},
  overrides: {
    audience?: string;
    issuer?: string;
    expiresAt?: number;
    key?: CryptoKey;
  } = {},
) {
  const now = Math.floor(Date.now() / 1000);
  return await new SignJWT({
    nonce: await sha256Hex(NONCE),
    email: "person@example.com",
    email_verified: true,
    name: "Ada Lovelace",
    picture: "https://example.com/ada.png",
    ...claims,
  })
    .setProtectedHeader({ alg: "RS256", kid: "google-key" })
    .setIssuer(overrides.issuer ?? "https://accounts.google.com")
    .setAudience(overrides.audience ?? AUDIENCE)
    .setSubject(SUB)
    .setIssuedAt(now - 60)
    .setExpirationTime(overrides.expiresAt ?? now + 600)
    .sign(overrides.key ?? googleKey);
}

function signIn(
  backend: ReturnType<typeof newConvexTest>,
  params: Record<string, string>,
) {
  return backend.action(api.auth.signIn, {
    provider: "google-native",
    params,
  });
}

const tables = (backend: ReturnType<typeof newConvexTest>) =>
  backend.run(async (ctx) => ({
    users: await ctx.db.query("users").collect(),
    accounts: await ctx.db.query("authAccounts").collect(),
  }));

beforeEach(async () => {
  vi.useFakeTimers();
  const pair = await generateKeyPair("RS256");
  googleKey = pair.privateKey;
  strangerKey = (await generateKeyPair("RS256")).privateKey;
  const jwks = {
    keys: [{ ...(await exportJWK(pair.publicKey)), kid: "google-key" }],
  };
  safeFetch.mockImplementation(async (url: string) => {
    if (url !== "https://www.googleapis.com/oauth2/v3/certs")
      throw new Error("Unexpected fetch");
    return {
      ok: true,
      status: 200,
      finalUrl: url,
      contentType: "application/json",
      bytes: new TextEncoder().encode(JSON.stringify(jwks)),
    };
  });
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const session = await generateKeyPair("RS256", { extractable: true });
  vi.stubEnv("JWT_PRIVATE_KEY", await exportPKCS8(session.privateKey));
  vi.stubEnv("CONVEX_SITE_URL", "https://example.convex.site");
  vi.stubEnv("AUTH_GOOGLE_IOS_CLIENT_IDS", ` other-client , ${AUDIENCE},`);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("native Sign in with Google", () => {
  it("creates a user under the Google provider, keyed by the token subject", async () => {
    const backend = newConvexTest();

    const result = await signIn(backend, {
      idToken: await idToken(),
      nonce: NONCE,
    });
    await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);

    expect(result).toMatchObject({
      tokens: { token: expect.any(String), refreshToken: expect.any(String) },
    });
    const { users, accounts } = await tables(backend);
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({
      name: "Ada Lovelace",
      email: "person@example.com",
      image: "https://example.com/ada.png",
    });
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      provider: "google",
      providerAccountId: SUB,
      userId: users[0]?._id,
    });
  });

  it("signs into the user the web Google flow already made for the subject", async () => {
    const backend = newConvexTest();
    const webUserId = await backend.run(async (ctx) => {
      const userId = await ctx.db.insert("users", {
        name: "Web Person",
        email: "web@example.com",
      });
      await ctx.db.insert("authAccounts", {
        userId,
        provider: "google",
        providerAccountId: SUB,
      });
      return userId;
    });

    const result = await signIn(backend, {
      idToken: await idToken(),
      nonce: NONCE,
    });
    await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);

    expect(result).toMatchObject({ tokens: { token: expect.any(String) } });
    const { users, accounts } = await tables(backend);
    expect(users).toHaveLength(1);
    expect(users[0]?._id).toBe(webUserId);
    expect(accounts).toHaveLength(1);
  });

  async function existingEmailUser(
    backend: ReturnType<typeof newConvexTest>,
    email: string,
  ) {
    return await backend.run(async (ctx) =>
      ctx.db.insert("users", { email, emailVerificationTime: 1 }),
    );
  }

  it.each([
    ["a Gmail address", "person@gmail.com", {}],
    ["a Workspace address", "person@company.com", { hd: "company.com" }],
  ])("links to the user who already owns %s", async (_case, email, claims) => {
    const backend = newConvexTest();
    const ownerId = await existingEmailUser(backend, email);

    await signIn(backend, {
      idToken: await idToken({ email, ...claims }),
      nonce: NONCE,
    });
    await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);

    const { users, accounts } = await tables(backend);
    expect(users).toHaveLength(1);
    expect(accounts[0]?.userId).toBe(ownerId);
  });

  it("does not link by an address Google cannot vouch for still being theirs", async () => {
    const backend = newConvexTest();
    const ownerId = await existingEmailUser(backend, "person@example.com");

    await signIn(backend, {
      idToken: await idToken({ email: "person@example.com" }),
      nonce: NONCE,
    });
    await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);

    const { users, accounts } = await tables(backend);
    expect(users).toHaveLength(2);
    expect(accounts[0]?.userId).not.toBe(ownerId);
  });

  it("does not write an email Google has not verified", async () => {
    const backend = newConvexTest();

    await signIn(backend, {
      idToken: await idToken({ email_verified: false }),
      nonce: NONCE,
    });
    await backend.finishAllScheduledFunctions(vi.runOnlyPendingTimers);

    const { users } = await tables(backend);
    expect(users).toHaveLength(1);
    expect(users[0]).not.toHaveProperty("email");
  });

  it.each([
    [
      "a token for another client",
      () => idToken({}, { audience: "stranger.apps.googleusercontent.com" }),
    ],
    ["a token answering another nonce", () => idToken({ nonce: "x" })],
    [
      "a token from another issuer",
      () => idToken({}, { issuer: "https://accounts.example.com" }),
    ],
    [
      "an expired token",
      () => idToken({}, { expiresAt: Math.floor(Date.now() / 1000) - 10 }),
    ],
    ["a token Google did not sign", () => idToken({}, { key: strangerKey })],
    ["no token at all", async () => undefined],
  ])("signs nobody in with %s", async (_case, token) => {
    const backend = newConvexTest();
    const minted = await token();

    const result = await signIn(backend, {
      ...(minted === undefined ? {} : { idToken: minted }),
      nonce: NONCE,
    });

    expect(result).toEqual({ tokens: null });
    const { users, accounts } = await tables(backend);
    expect(users).toHaveLength(0);
    expect(accounts).toHaveLength(0);
  });

  it("signs nobody in when Google's keys cannot be downloaded", async () => {
    safeFetch.mockResolvedValue({ ok: false, code: "timeout" });
    const backend = newConvexTest();

    const result = await signIn(backend, {
      idToken: await idToken(),
      nonce: NONCE,
    });

    expect(result).toEqual({ tokens: null });
    expect((await tables(backend)).users).toHaveLength(0);
  });

  it.each([
    ["unset", undefined],
    ["empty", " , "],
  ])("signs nobody in when the client ids are %s", async (_case, value) => {
    vi.stubEnv("AUTH_GOOGLE_IOS_CLIENT_IDS", value);
    const backend = newConvexTest();

    const result = await signIn(backend, {
      idToken: await idToken(),
      nonce: NONCE,
    });

    expect(result).toEqual({ tokens: null });
    expect((await tables(backend)).users).toHaveLength(0);
  });
});
