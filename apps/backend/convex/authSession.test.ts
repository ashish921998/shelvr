// @vitest-environment edge-runtime
import { exportPKCS8, generateKeyPair } from "jose";
import { afterEach, describe, expect, it, vi } from "vitest";

import { api } from "./_generated/api";
import { newConvexTest } from "./test.setup";

const DAY_MS = 24 * 60 * 60 * 1000;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function signedIn() {
  const { privateKey } = await generateKeyPair("RS256", { extractable: true });
  vi.stubEnv("AUTH_ENABLE_ANONYMOUS", "true");
  vi.stubEnv("JWT_PRIVATE_KEY", await exportPKCS8(privateKey));
  vi.stubEnv("CONVEX_SITE_URL", "https://example.convex.site");
  const backend = newConvexTest();
  const result = await backend.action(api.auth.signIn, {
    provider: "anonymous",
  });
  const refreshToken = result.tokens?.refreshToken;
  if (!refreshToken) throw new Error("sign-in issued no refresh token");
  return { backend, refreshToken };
}

async function refresh(
  backend: ReturnType<typeof newConvexTest>,
  refreshToken: string,
) {
  const result = await backend.action(api.auth.signIn, { refreshToken });
  return result.tokens ?? null;
}

describe("sign-in session length", () => {
  it("keeps a session and its refresh token for a year", async () => {
    const start = Date.UTC(2026, 0, 1);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(start);
    const { backend } = await signedIn();

    const [session] = await backend.run((ctx) =>
      ctx.db.query("authSessions").collect(),
    );
    const [token] = await backend.run((ctx) =>
      ctx.db.query("authRefreshTokens").collect(),
    );
    expect(session?.expirationTime).toBe(start + 365 * DAY_MS);
    expect(token?.expirationTime).toBe(start + 365 * DAY_MS);
  });

  it("still refreshes after 31 days in use and after 200 days away", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.UTC(2026, 0, 1));
    const { backend, refreshToken } = await signedIn();

    vi.setSystemTime(Date.UTC(2026, 1, 1));
    const month = await refresh(backend, refreshToken);
    expect(month).toMatchObject({ token: expect.any(String) });

    vi.setSystemTime(Date.UTC(2026, 7, 20));
    const away = await refresh(backend, month?.refreshToken ?? "");
    expect(away).toMatchObject({ token: expect.any(String) });
  });

  it("signs out a year after sign-in, even with a newer refresh token", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.UTC(2026, 0, 1));
    const { backend, refreshToken } = await signedIn();

    vi.setSystemTime(Date.UTC(2026, 11, 1));
    const late = await refresh(backend, refreshToken);
    expect(late).toMatchObject({ refreshToken: expect.any(String) });

    vi.setSystemTime(Date.UTC(2027, 0, 2));
    expect(await refresh(backend, late?.refreshToken ?? "")).toBeNull();
  });
});
