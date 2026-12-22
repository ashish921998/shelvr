import { execFileSync } from "node:child_process";
import {
  closeSync,
  createReadStream,
  mkdirSync,
  openSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isMainModule } from "./main-module.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MAX_BATCH = 100;
const MAX_BATCH_BYTES = 100_000;
const PREVIEW = "placeImportPreview:previewBatch";
const USAGE = `Usage:
  node tools/place-import.mjs prepare <overture|foursquare> <release> <places.jsonl> <new directory>
  node tools/place-import.mjs preview <directory>
`;

registerHooks({
  resolve(specifier, context, next) {
    const typescript =
      context.parentURL?.endsWith(".ts") && /^\.[^?]*\/\w+$/.test(specifier);
    return next(typescript ? `${specifier}.ts` : specifier, context);
  },
});
const { normalizeOpenPlace } =
  await import("../apps/backend/convex/model/openPlaces.ts");
const { releaseTime } =
  await import("../apps/backend/convex/model/openRelease.ts");
const { previewReport } =
  await import("../apps/backend/convex/model/previewCounts.ts");

async function* lines(file) {
  let rest = "";
  for await (const chunk of createReadStream(file, "utf8")) {
    const parts = (rest + chunk).split("\n");
    rest = parts.pop();
    yield* parts;
  }
  if (rest !== "") yield rest;
}
const add = (counts, key) => {
  counts[key] = (counts[key] ?? 0) + 1;
};
const ranked = (counts) =>
  Object.fromEntries(Object.entries(counts).sort(([, a], [, b]) => b - a));

function parse(line) {
  try {
    return JSON.parse(line.replace(/^\x1e/, ""));
  } catch {
    return null;
  }
}

function sourceRecord(feature) {
  const sources = feature?.properties?.sources;
  const whole = Array.isArray(sources)
    ? sources.find(
        (source) =>
          source?.property === "" &&
          typeof source.dataset === "string" &&
          typeof source.record_id === "string",
      )
    : undefined;
  return whole ? `${whole.dataset} ${whole.record_id}` : undefined;
}

export async function prepare({ provider, release, input, output }) {
  if (provider !== "overture" && provider !== "foursquare")
    throw new Error("Pass overture or foursquare");
  releaseTime(provider, release, Date.now());
  mkdirSync(output);
  const totals = { read: 0, kept: 0, duplicateIds: 0, sharedSourceRecords: 0 };
  const rejected = {};
  const unsupportedTypes = {};
  const bounds = { south: 90, west: 180, north: -90, east: -180 };
  const refs = new Set();
  const sources = new Set();
  let batches = 0;
  let places = [];
  let bytes = 0;
  const file = openSync(join(output, "batches.jsonl"), "wx");
  const flush = () => {
    if (places.length === 0) return;
    writeFileSync(file, `${JSON.stringify({ provider, release, places })}\n`);
    batches++;
    places = [];
    bytes = 0;
  };
  try {
    for await (const line of lines(input)) {
      if (line.trim() === "") continue;
      totals.read++;
      const raw = parse(line);
      const result = normalizeOpenPlace(provider, raw);
      if (result.kind === "rejected") {
        add(rejected, result.reason);
        if (result.type !== undefined) add(unsupportedTypes, result.type);
        continue;
      }
      const { place } = result;
      if (refs.has(place.ref)) {
        totals.duplicateIds++;
        continue;
      }
      refs.add(place.ref);
      const source = sourceRecord(raw);
      if (source !== undefined && sources.has(source))
        totals.sharedSourceRecords++;
      sources.add(source);
      totals.kept++;
      bounds.south = Math.min(bounds.south, place.lat);
      bounds.north = Math.max(bounds.north, place.lat);
      bounds.west = Math.min(bounds.west, place.lng);
      bounds.east = Math.max(bounds.east, place.lng);
      const size = Buffer.byteLength(JSON.stringify(place)) + 1;
      if (places.length === MAX_BATCH || bytes + size > MAX_BATCH_BYTES)
        flush();
      places.push(place);
      bytes += size;
    }
    flush();
  } finally {
    closeSync(file);
  }
  const manifest = {
    provider,
    release,
    batches,
    ...totals,
    ...(totals.kept > 0 ? { bounds } : {}),
    rejected: ranked(rejected),
    unsupportedTypes: ranked(unsupportedTypes),
  };
  writeFileSync(
    join(output, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    { flag: "wx" },
  );
  return manifest;
}

function convexRun(batch) {
  const output = execFileSync(
    "pnpm",
    ["--filter", "backend", "exec", "convex", "run", PREVIEW, batch],
    { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  );
  return JSON.parse(output);
}

export async function preview(directory, run = convexRun) {
  const manifest = JSON.parse(
    readFileSync(join(directory, "manifest.json"), "utf8"),
  );
  const parts = [];
  let failedBatch;
  for await (const batch of lines(join(directory, "batches.jsonl"))) {
    try {
      if (parts.length === manifest.batches) throw new Error("Extra batch");
      const request = { ...JSON.parse(batch), now: Date.now() };
      const part = await run(JSON.stringify(request));
      if (part.records.total !== request.places.length)
        throw new Error("Partial answer");
      parts.push(part);
    } catch {
      failedBatch = parts.length + 1;
      break;
    }
  }
  return {
    dataset: manifest,
    ...previewReport(
      { batches: manifest.batches, records: manifest.kept },
      parts,
      failedBatch,
    ),
  };
}

if (isMainModule(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2);
  let result;
  if (command === "prepare" && args.length === 4) {
    const [provider, release, input, output] = args;
    result = await prepare({ provider, release, input, output });
  } else if (command === "preview" && args.length === 1) {
    result = await preview(args[0]);
    if (result.status !== "complete") process.exitCode = 1;
  } else {
    process.stderr.write(USAGE);
    process.exitCode = 1;
  }
  if (result) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
