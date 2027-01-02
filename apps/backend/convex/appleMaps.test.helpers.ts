import { vi } from "vitest";

export async function appleMapsTestKey(): Promise<string> {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const der = new Uint8Array(
    await crypto.subtle.exportKey("pkcs8", pair.privateKey),
  );
  return btoa(String.fromCharCode(...der));
}

export async function stubAppleMapsEnv(): Promise<void> {
  vi.stubEnv("APPLE_MAPS_PRIVATE_KEY", await appleMapsTestKey());
  vi.stubEnv("APPLE_MAPS_KEY_ID", "KEY1");
  vi.stubEnv("APPLE_MAPS_TEAM_ID", "TEAM1");
}

export async function stubAppleMaps(
  answer: (url: URL) => Response | Promise<Response>,
) {
  await stubAppleMapsEnv();
  const fetchMock = vi.fn(async (input: string) => {
    const url = new URL(input);
    return url.pathname === "/v1/token"
      ? Response.json({ accessToken: "maps" })
      : await answer(url);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
