// @vitest-environment edge-runtime
import { exportJWK, generateKeyPair, SignJWT, type JSONWebKeySet } from "jose";
import { beforeAll, describe, expect, it } from "vitest";

import { sha256Hex } from "./captureTokens";
import { verifyGoogleIdToken } from "./googleIdToken";

const NONCE = "raw-nonce";
const AUDIENCE = "ios-client.apps.googleusercontent.com";

let google: CryptoKey;
let stranger: CryptoKey;
let jwks: JSONWebKeySet;

async function mint(
  overrides: {
    issuer?: string;
    audience?: string;
    expiresAt?: number;
    nonce?: string;
    key?: CryptoKey;
    claims?: Record<string, unknown>;
  } = {},
) {
  const now = Math.floor(Date.now() / 1000);
  return await new SignJWT({
    nonce: await sha256Hex(overrides.nonce ?? NONCE),
    email: "person@example.com",
    email_verified: true,
    name: "Ada Lovelace",
    picture: "https://example.com/ada.png",
    ...overrides.claims,
  })
    .setProtectedHeader({ alg: "RS256", kid: "google-key" })
    .setIssuer(overrides.issuer ?? "https://accounts.google.com")
    .setAudience(overrides.audience ?? AUDIENCE)
    .setSubject("google-sub-1")
    .setIssuedAt(now - 60)
    .setExpirationTime(overrides.expiresAt ?? now + 600)
    .sign(overrides.key ?? google);
}

const verify = (idToken: string, nonce = NONCE) =>
  verifyGoogleIdToken({
    idToken,
    nonce,
    audiences: [AUDIENCE],
    keys: async () => jwks,
  });

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  google = pair.privateKey;
  stranger = (await generateKeyPair("RS256")).privateKey;
  jwks = {
    keys: [{ ...(await exportJWK(pair.publicKey)), kid: "google-key" }],
  };
});

describe("verifyGoogleIdToken", () => {
  it("returns the profile of a valid token", async () => {
    await expect(verify(await mint())).resolves.toEqual({
      sub: "google-sub-1",
      email: "person@example.com",
      emailOwned: false,
      name: "Ada Lovelace",
      picture: "https://example.com/ada.png",
    });
  });

  it("accepts the bare accounts.google.com issuer", async () => {
    await expect(
      verify(await mint({ issuer: "accounts.google.com" })),
    ).resolves.toMatchObject({ sub: "google-sub-1" });
  });

  it.each([
    ["a Gmail address", { email: "Person@Gmail.com" }, true],
    ["a Workspace account", { hd: "example.com" }, true],
    ["any other address", {}, false],
  ])("says whether Google vouches for %s", async (_case, claims, owned) => {
    const token = await mint({ claims });

    await expect(verify(token)).resolves.toMatchObject({ emailOwned: owned });
  });

  it("drops an email Google has not verified", async () => {
    const token = await mint({ claims: { email_verified: false } });

    await expect(verify(token)).resolves.not.toHaveProperty("email");
  });

  it.each([
    ["wrong_audience", { audience: "other.apps.googleusercontent.com" }],
    ["wrong_issuer", { issuer: "https://accounts.example.com" }],
    ["expired", { expiresAt: Math.floor(Date.now() / 1000) - 10 }],
    ["wrong_nonce", { nonce: "another-sign-in" }],
  ] as const)("rejects a token with %s", async (code, overrides) => {
    await expect(verify(await mint(overrides))).rejects.toMatchObject({
      name: "GoogleIdTokenError",
      code,
    });
  });

  it("rejects a token Google's keys did not sign", async () => {
    await expect(verify(await mint({ key: stranger }))).rejects.toMatchObject({
      code: "bad_signature",
    });
  });

  it("rejects the hashed nonce in place of the raw one", async () => {
    await expect(
      verify(await mint(), await sha256Hex(NONCE)),
    ).rejects.toMatchObject({ code: "wrong_nonce" });
  });

  it.each([
    [
      "the key download fails",
      () => Promise.reject(new TypeError("fetch failed")),
    ],
    ["the key set is malformed", async () => ({ keys: "nope" }) as never],
  ])("reports keys_unavailable when %s", async (_case, keys) => {
    await expect(
      verifyGoogleIdToken({
        idToken: await mint(),
        nonce: NONCE,
        audiences: [AUDIENCE],
        keys,
      }),
    ).rejects.toMatchObject({ code: "keys_unavailable" });
  });
});
