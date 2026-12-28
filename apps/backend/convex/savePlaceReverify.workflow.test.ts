import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import type { TableNames } from "./_generated/dataModel";
import { newConvexTest } from "./test.setup";

type Apple = {
  reply: (href: string) => Promise<{ status: number; body: object }>;
};
type Tools = {
  fakeApple: () => Apple;
  verifySavePlaceReverify: (options: {
    call: (name: string, args: object, person?: string) => Promise<unknown>;
    rows: (table: TableNames) => Promise<unknown[]>;
    addRows: (table: TableNames, rows: object[]) => Promise<void>;
    turn: (value: string, control: string) => Promise<void>;
    rest: () => Promise<unknown>;
    log: (line: string) => void;
    apple: Apple;
    dense: number;
    ordinary: number;
  }) => Promise<void>;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
  for (const level of ["log", "warn", "error"] as const)
    vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("passes the local verification workflow", async () => {
  const { fakeApple, verifySavePlaceReverify } = (await import(
    new URL("../../../tools/verify-save-place-reverify.mjs", import.meta.url)
      .href
  )) as Tools;
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const key = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
  vi.stubEnv("APPLE_MAPS_PRIVATE_KEY", Buffer.from(key).toString("base64"));
  vi.stubEnv("APPLE_MAPS_KEY_ID", "SYNTHETIC");
  vi.stubEnv("APPLE_MAPS_TEAM_ID", "SYNTHETIC");
  const apple = fakeApple();
  vi.stubGlobal("fetch", async (href: string) => {
    const { status, body } = await apple.reply(href);
    return Response.json(body, { status });
  });
  const t = newConvexTest({ transactionLimits: true });
  const steps: string[] = [];
  const latest = () =>
    t.run((ctx) => ctx.db.query("savePlaceReverifyRuns").order("desc").first());
  await verifySavePlaceReverify({
    call: async (name, args, person) => {
      const input = args as Record<string, unknown>;
      const as =
        person === undefined
          ? t
          : t.withIdentity({ subject: `${person}|verification` });
      return name.endsWith(":preview")
        ? await as.action(makeFunctionReference<"action">(name), input)
        : await as.mutation(makeFunctionReference<"mutation">(name), input);
    },
    rows: (table) => t.run((ctx) => ctx.db.query(table).collect()),
    addRows: (table, rows) =>
      t.run(async (ctx) => {
        for (const row of rows) await ctx.db.insert(table, row as never);
      }),
    turn: async (value, control) => {
      vi.stubEnv(control, value);
    },
    rest: async () => {
      let run = await latest();
      while (run?.state === "running") {
        await t.action(internal.savePlaceReverify.runStep, {
          runId: run._id,
          step: run.step,
        });
        run = await latest();
      }
      return run;
    },
    log: (line) => steps.push(line),
    apple,
    dense: 3,
    ordinary: 40,
  });
  expect(steps).toHaveLength(7);
}, 60_000);
