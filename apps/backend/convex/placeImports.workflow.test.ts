import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeFunctionReference } from "convex/server";
import type { TableNames } from "./_generated/dataModel";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seedLisbon } from "./placeImportPreview.test.helpers";
import { AREA, RELEASES, reviews } from "./placeImports.test.helpers";
import { newConvexTest, type TestBackend } from "./test.setup";

type Call = (name: string, args: unknown) => Promise<unknown>;

type Verify = (options: {
  call: Call;
  rows: (table: TableNames) => Promise<unknown[]>;
  log: (line: string) => void;
  wait: () => Promise<void>;
}) => Promise<void>;

type Tool = {
  prepare: (options: {
    provider: "overture";
    release: string;
    input: string;
    output: string;
    coverage: typeof AREA;
  }) => Promise<{ rejected: Record<string, number> }>;
  validate: (directory: string) => Promise<{ status: string }>;
  savePreview: (
    directory: string,
    target: string,
    run: (request: string) => Promise<unknown>,
  ) => Promise<{
    status: string;
    readiness: { ready: boolean };
  }>;
  start: (
    directory: string,
    options: { target: string; call: Call; wait: () => Promise<void> },
  ) => Promise<{
    state: string;
    unidentified: number;
    dismissedReviews: number;
    counts: Record<string, Record<string, number>>;
  }>;
};

const toolAt = (name: string) =>
  new URL(`../../../tools/${name}`, import.meta.url).href;
const KINDS: Record<string, "query" | "action"> = {
  "placeImportPreview:previewBatch": "query",
  "placeImports:audit": "action",
  "placeRefs:audit": "action",
};

const callOn =
  (t: TestBackend): Call =>
  async (name, args) => {
    const input = (
      typeof args === "string" ? JSON.parse(args) : args
    ) as Record<string, unknown>;
    switch (KINDS[name]) {
      case "query":
        return await t.query(makeFunctionReference<"query">(name), input);
      case "action":
        return await t.action(makeFunctionReference<"action">(name), input);
      default:
        return await t.mutation(makeFunctionReference<"mutation">(name), input);
    }
  };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 22) });
});
afterEach(() => {
  vi.useRealTimers();
});

const cancelThrowsAtOnce =
  (call: Call): Call =>
  (name, args) => {
    if (name === "placeImports:cancel")
      throw new Error(
        "Command failed: pnpm\nUncaught Error: Cannot cancel an import that is finalizing",
      );
    return call(name, args);
  };

it.each([
  ["", (call: Call) => call],
  [" when the command line throws at once", cancelThrowsAtOnce],
])(
  "passes the local verification workflow%s",
  async (_, adapt) => {
    const { verifyPlaceImport } = (await import(
      toolAt("verify-place-import.mjs")
    )) as { verifyPlaceImport: Verify };
    const t = newConvexTest({ transactionLimits: true });
    const steps: string[] = [];
    await verifyPlaceImport({
      call: adapt(callOn(t)),
      rows: (table) => t.run((ctx) => ctx.db.query(table).collect()),
      log: (line) => steps.push(line),
      wait: async () => {},
    });
    expect(steps).toHaveLength(16);
  },
  120_000,
);

type Change = {
  name?: string;
  lat?: number;
  locality?: string;
  [property: string]: unknown;
};

const feature = (
  id: string,
  {
    name = `Cafe ${id}`,
    lat = 38.72,
    locality = "Lisboa",
    ...properties
  }: Change = {},
) => ({
  type: "Feature",
  id,
  geometry: { type: "Point", coordinates: [-9.14, lat] },
  properties: {
    names: { primary: name },
    taxonomy: { hierarchy: ["food_and_drink", "casual_eatery", "cafe"] },
    confidence: 0.9,
    addresses: [{ locality }],
    sources: [{ property: "", dataset: "meta", license: "CC0-1.0" }],
    ...properties,
  },
});

async function toolOn(t: TestBackend, directory: string) {
  const tool = (await import(toolAt("place-import.mjs"))) as Tool;
  const call = callOn(t);
  const options = { target: "test", call, wait: async () => {} };
  const prepared = async (release: string, rows: unknown[]) => {
    const input = join(directory, `${release}.jsonl`);
    const output = join(directory, release);
    writeFileSync(input, rows.map((row) => JSON.stringify(row)).join("\n"));
    const provider = "overture" as const;
    const manifest = await tool.prepare({
      ...{ provider, release, input, output },
      coverage: AREA,
    });
    return { output, manifest };
  };
  const preview = (output: string) =>
    tool.savePreview(output, "test", (request) =>
      call("placeImportPreview:previewBatch", request),
    );
  return {
    prepared,
    preview,
    validate: tool.validate,
    async importRows(release: string, rows: unknown[]) {
      const { output, manifest } = await prepared(release, rows);
      await preview(output);
      return { manifest, run: await tool.start(output, options) };
    },
  };
}

const openRefs = async (t: TestBackend) =>
  (await reviews(t))
    .filter(({ status }) => status === "open")
    .map(({ ref }) => ref);

describe("source rows that prepare leaves out", () => {
  let directory: string;
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "shelvr-import-rows-"));
  });
  afterEach(() => rmSync(directory, { recursive: true }));

  it("do not dismiss the review of a venue whose new record is invalid", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const { importRows } = await toolOn(t, directory);
    const lost = { locality: "Unlisted" };
    await importRows(RELEASES.older, [feature("old", lost)]);
    expect(await reviews(t)).toMatchObject([
      { reason: "unknown_city", ref: "old", status: "open" },
    ]);
    const { manifest, run } = await importRows(RELEASES.middle, [
      feature("old", { ...lost, lat: 141 }),
      feature("other"),
    ]);
    expect(manifest.rejected).toEqual({ invalid_point: 1 });
    expect(run).toMatchObject({ state: "completed", dismissedReviews: 0 });
    expect(await reviews(t)).toMatchObject([{ status: "open" }]);
  });

  const LEFT_OUT = {
    "has no name": { name: " " },
    "is of a type we do not take": {
      taxonomy: { hierarchy: ["health_care", "hospital"] },
    },
    "has no type": { taxonomy: {} },
    "has no licence": { sources: [{ property: "", dataset: "meta" }] },
    "moved outside the coverage": { lat: 41 },
  };
  it.each(Object.entries(LEFT_OUT))(
    "keep only their own review when the row %s",
    async (_, change) => {
      const t = newConvexTest();
      await seedLisbon(t);
      const { importRows } = await toolOn(t, directory);
      const lost = { locality: "Unlisted" };
      await importRows(RELEASES.older, [
        feature("old", lost),
        feature("gone", lost),
      ]);
      const { run } = await importRows(RELEASES.middle, [
        feature("old", { ...lost, ...change }),
        feature("other"),
      ]);
      expect(run).toMatchObject({
        unidentified: 0,
        dismissedReviews: 1,
        counts: { records: { total: 2, skipped: 1 } },
      });
      expect(await openRefs(t)).toEqual(["old"]);
      const { run: last } = await importRows(RELEASES.newer, [
        feature("other"),
      ]);
      expect(last.dismissedReviews).toBe(1);
    },
  );

  it("keep every review when a row has no usable id", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const { importRows } = await toolOn(t, directory);
    await importRows(RELEASES.older, [feature("old", { locality: "No" })]);
    const { run } = await importRows(RELEASES.middle, [
      feature(" "),
      feature("other"),
    ]);
    expect(run).toMatchObject({ unidentified: 1, dismissedReviews: 0 });
    expect(await openRefs(t)).toEqual(["old"]);
  });

  it("keep the review of the Foursquare id they name", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const { importRows } = await toolOn(t, directory);
    const linked = (id: string) => ({
      sources: [
        {
          property: "",
          dataset: "Foursquare",
          license: "CC0-1.0",
          record_id: id.padStart(24, "0"),
        },
      ],
    });
    await importRows(RELEASES.older, [feature("old", linked("1"))]);
    await importRows(RELEASES.middle, [feature("old", linked("2"))]);
    expect(await reviews(t)).toMatchObject([
      { provider: "foursquare", reason: "provider_conflict", status: "open" },
    ]);
    const { run } = await importRows(RELEASES.newer, [
      feature("old", { ...linked("2"), name: "" }),
      feature("other"),
    ]);
    expect(run.dismissedReviews).toBe(0);
    const [source] = linked("2").sources;
    for (const [day, sources] of [
      undefined,
      [],
      [{}],
      [null],
      [{ ...source, property: null }],
      [{ ...source, record_id: "unusable" }],
      [...linked("3").sources, source],
    ].entries()) {
      const { run: blank } = await importRows(`2026-12-${17 + day - 1}.1`, [
        feature("old", { sources, name: "" }),
        feature("other"),
      ]);
      expect(blank).toMatchObject({ unidentified: 1, dismissedReviews: 0 });
    }
    const unreadable = [{ ...source, dataset: undefined }];
    const { run: kept } = await importRows("2026-12-22.9", [
      feature("old", { sources: unreadable }),
      feature("other"),
    ]);
    expect(kept).toMatchObject({
      unidentified: 1,
      dismissedReviews: 0,
      counts: { records: { total: 2, skipped: 0 } },
    });
  });

  it("let a valid row of the same release correct the review", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const { importRows } = await toolOn(t, directory);
    const lost = { locality: "Unlisted" };
    await importRows(RELEASES.older, [feature("old", lost)]);
    await importRows(RELEASES.middle, [
      feature("old", { ...lost, name: " " }),
      feature("old", { ...lost, name: "New name", lat: 38.721 }),
    ]);
    expect(await reviews(t)).toMatchObject([
      { status: "open", name: "New name", lat: 38.721 },
    ]);
  });

  it("still keep an older release out of the area", async () => {
    const t = newConvexTest();
    await seedLisbon(t);
    const { importRows } = await toolOn(t, directory);
    await importRows(RELEASES.middle, [
      feature("old", { lat: 141 }),
      feature("other"),
    ]);
    const { run } = await importRows(RELEASES.older, [feature("old")]);
    expect(run.counts.venues).toMatchObject({ outdated: 1, created: 0 });
  });

  it("never leave a ready preview of a file with an unreadable row", async () => {
    const t = newConvexTest();
    const { prepared, preview, validate } = await toolOn(t, directory);
    const { output } = await prepared(RELEASES.middle, [feature("a"), null]);
    expect((await validate(output)).status).toBe("invalid");
    expect(await preview(output)).toMatchObject({
      status: "complete",
      readiness: { ready: false },
    });
  });
});
