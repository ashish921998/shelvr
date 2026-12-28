import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { internal } from "./_generated/api";
import { newConvexTest } from "./test.setup";

const node = vi.hoisted(() => ({
  startedWith: undefined as string | undefined,
  fetches: 0,
}));

vi.mock("./_generated/server", async (original) => {
  const real = await original<typeof import("./_generated/server")>();
  const isNodeAction = () =>
    (new Error().stack ?? "")
      .split("\n")
      .some(
        (line) =>
          line.includes("placeEnrichmentPage.ts") && !line.includes("at async"),
      );
  return {
    ...real,
    env: new Proxy(real.env, {
      get: (live, key) =>
        key === "PLACE_ENRICHMENT_MODE" && isNodeAction()
          ? node.startedWith
          : Reflect.get(live, key),
    }),
  };
});

vi.mock("./model/safeFetch", async (original) => ({
  ...(await original<typeof import("./model/safeFetch")>()),
  safeFetch: async () => {
    node.fetches++;
    return { ok: false, code: "fetch_failed" };
  },
}));

beforeEach(() => {
  node.fetches = 0;
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const setMode = (mode: string | undefined) =>
  vi.stubEnv("PLACE_ENRICHMENT_MODE", mode);

async function setUp() {
  const t = newConvexTest();
  const placeId = await t.run(async (ctx) => {
    const website = "https://casa-exemplo.example/";
    const id = await ctx.db.insert("places", {
      name: "Casa Exemplo",
      city: "Lisbon",
      lat: 38.71,
      lng: -9.14,
      status: "catalog",
      addedAt: 1,
    });
    await ctx.db.insert("placeDetails", { placeId: id, website, updatedAt: 1 });
    await ctx.db.insert("placeFieldSources", {
      placeId: id,
      field: "contact",
      source: "editor",
      sourceUrl: website,
      observedAt: 1,
      locked: true,
    });
    return id;
  });
  return (confirmation: string) =>
    t.action(internal.placeEnrichmentPage.apply, { placeId, confirmation });
}

const confirmationAt = (time: number) => `${time}-${"0".repeat(64)}`;

it("follows the current mode in a Node process that started without one", async () => {
  node.startedWith = undefined;
  const apply = await setUp();
  for (const [mode, problem] of [
    [undefined, "disabled"],
    ["write", "invalid_confirmation"],
    ["preview", "disabled"],
    ["write", "invalid_confirmation"],
  ] as const) {
    setMode(mode);
    expect(await apply("invalid"), String(mode)).toEqual({ problem });
  }
  expect(await apply(confirmationAt(1))).toEqual({ problem: "stale_preview" });
  expect(node.fetches).toBe(0);
  expect(await apply(confirmationAt(Date.now()))).toEqual({
    problem: "fetch_failed",
  });
  expect(node.fetches).toBe(1);
});

it.each([undefined, "preview"])(
  "reads no site when the mode is now %s in a Node process that started with write",
  async (mode) => {
    node.startedWith = "write";
    const apply = await setUp();
    setMode(mode);
    expect(await apply(confirmationAt(Date.now()))).toEqual({
      problem: "disabled",
    });
    expect(node.fetches).toBe(0);
  },
);
