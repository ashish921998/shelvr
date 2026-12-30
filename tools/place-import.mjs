import {
  closeSync,
  createReadStream,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { isMainModule } from "./main-module.mjs";
import {
  chooseTarget,
  convexCall,
  drive,
  WHOLE_CATALOG,
} from "./place-import-run.mjs";

const MAX_BATCH_BYTES = 100_000;
const MAX_ARGUMENT_BYTES = 120_000;
export const PREVIEW = "placeImportPreview:previewBatch";
const USAGE = `Usage:
  node tools/place-import.mjs prepare <overture|foursquare> <release> <places.jsonl> <new directory> --coverage=<west,south,east,north>
  node tools/place-import.mjs validate <directory>
  node tools/place-import.mjs inspect <directory>
  node tools/place-import.mjs preview <directory>
  node tools/place-import.mjs start <directory>
  node tools/place-import.mjs resume <directory> <run id>
  node tools/place-import.mjs finish <run id>
  node tools/place-import.mjs status [run id]
  node tools/place-import.mjs pause <run id>
  node tools/place-import.mjs cancel <run id>
  node tools/place-import.mjs audit

Commands use the deployment that apps/backend is configured for. Production needs --prod,
and start, resume, finish, pause and cancel on production also need --confirm-production.

Exit codes: 0 done, 1 failed, incomplete or still finalizing, 2 wrong usage, 3 paused or cancelled.
`;

registerHooks({
  resolve(specifier, context, next) {
    const typescript =
      context.parentURL?.endsWith(".ts") && /^\.[^?]*\/\w+$/.test(specifier);
    return next(typescript ? `${specifier}.ts` : specifier, context);
  },
});
const {
  hasReadableIds,
  isSkipped,
  MAX_IMPORT_BATCH,
  normalizeOpenPlace,
  placeProblem,
  skippedPlace,
} = await import("../apps/backend/convex/model/openPlaces.ts");
const { releaseTime } =
  await import("../apps/backend/convex/model/openRelease.ts");
const { previewReport } =
  await import("../apps/backend/convex/model/previewCounts.ts");
const { batchDigest, covers, datasetChecksum, digestChain, validCoverage } =
  await import("../apps/backend/convex/model/openDataset.ts");
const { CarriedRows } =
  await import("../apps/backend/convex/model/carriedRows.ts");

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

const headerOf = (manifest) => ({
  provider: manifest.provider,
  release: manifest.release,
  coverage: manifest.coverage,
  batches: manifest.batches,
  records: manifest.kept + manifest.skipped,
  unidentified: manifest.unidentified,
});

async function checksumOf(manifest, digests) {
  const header = headerOf(manifest);
  const [first] = await digestChain(header, digests);
  return await datasetChecksum(header, first);
}

const readJson = (directory, file) =>
  JSON.parse(readFileSync(join(directory, file), "utf8"));

export async function prepare({ provider, release, input, output, coverage }) {
  if (provider !== "overture" && provider !== "foursquare")
    throw new Error("Pass overture or foursquare");
  releaseTime(provider, release, Date.now());
  if (coverage !== undefined && !validCoverage(coverage))
    throw new Error("Pass coverage as west,south,east,north in degrees");
  mkdirSync(output);
  const totals = {
    read: 0,
    kept: 0,
    duplicateIds: 0,
    sharedSourceRecords: 0,
    outsideCoverage: 0,
    skipped: 0,
    unidentified: 0,
    keptUnidentified: 0,
  };
  const rejected = {};
  const unsupportedTypes = {};
  const bounds = { south: 90, west: 180, north: -90, east: -180 };
  const refs = new Set();
  const sources = new Set();
  const digests = [];
  let places = [];
  let bytes = 0;
  const file = openSync(join(output, "batches.jsonl"), "wx");
  const flush = async () => {
    if (places.length === 0) return;
    writeFileSync(file, `${JSON.stringify({ provider, release, places })}\n`);
    digests.push(await batchDigest(places));
    places = [];
    bytes = 0;
  };
  const send = async (place) => {
    const size = Buffer.byteLength(JSON.stringify(place)) + 1;
    if (places.length === MAX_IMPORT_BATCH || bytes + size > MAX_BATCH_BYTES)
      await flush();
    places.push(place);
    bytes += size;
  };
  const skip = async (raw) => {
    const place = skippedPlace(provider, raw);
    if (place === null) {
      totals.unidentified++;
      return;
    }
    totals.skipped++;
    await send(place);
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
        await skip(raw);
        continue;
      }
      const { place } = result;
      if (refs.has(place.ref)) {
        totals.duplicateIds++;
        await skip(raw);
        continue;
      }
      refs.add(place.ref);
      if (coverage !== undefined && !covers(coverage, place)) {
        totals.outsideCoverage++;
        await skip(raw);
        continue;
      }
      const source = sourceRecord(raw);
      if (source !== undefined && sources.has(source))
        totals.sharedSourceRecords++;
      sources.add(source);
      totals.kept++;
      if (!hasReadableIds(provider, raw)) {
        totals.unidentified++;
        totals.keptUnidentified++;
      }
      bounds.south = Math.min(bounds.south, place.lat);
      bounds.north = Math.max(bounds.north, place.lat);
      bounds.west = Math.min(bounds.west, place.lng);
      bounds.east = Math.max(bounds.east, place.lng);
      await send(place);
    }
    await flush();
  } finally {
    closeSync(file);
  }
  const area = coverage ?? (totals.kept > 0 ? bounds : undefined);
  const known = {
    provider,
    release,
    batches: digests.length,
    ...totals,
    ...(area === undefined ? {} : { coverage: area }),
  };
  const manifest = {
    ...known,
    ...(totals.kept > 0
      ? { bounds, checksum: await checksumOf(known, digests) }
      : {}),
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

async function* batchesOf(directory) {
  for await (const line of lines(join(directory, "batches.jsonl"))) {
    const batch = parse(line);
    yield Array.isArray(batch?.places) ? batch : null;
  }
}

const PROBLEMS = {
  empty: "the dataset is empty",
  altered: "the dataset does not match its checksum",
  invalidRelease: "the release is not valid",
  invalidCoverage: "the coverage is not valid",
  unreadableSource: "the source file has rows that could not be read",
  unreadableBatch: "a batch cannot be read",
  oversizedBatch: "a batch is too large",
  otherRelease: "a batch names another provider or release",
  otherCounts: "the manifest counts other batches or records",
  repeatedId: "an id appears twice",
  invalidRecord: "a record is not valid",
  outsideCoverage: "a record is outside the coverage",
};

const sum = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);

function manifestProblems({ provider, release, coverage, ...manifest }) {
  const problems = [];
  try {
    releaseTime(provider, release, Date.now());
  } catch {
    problems.push("invalidRelease");
  }
  if (manifest.kept > 0 && !readableCoverage(coverage))
    problems.push("invalidCoverage");
  const { read, kept, skipped, unidentified, rejected = {} } = manifest;
  const { duplicateIds, outsideCoverage, keptUnidentified } = manifest;
  if (rejected.not_a_place) problems.push("unreadableSource");
  const left = skipped + unidentified - keptUnidentified;
  if (
    read !== kept + left ||
    left !== sum(rejected) + duplicateIds + outsideCoverage
  )
    problems.push("otherCounts");
  return problems;
}

const readableCoverage = (coverage) =>
  ["west", "south", "east", "north"].every((side) =>
    Number.isFinite(coverage?.[side]),
  ) && validCoverage(coverage);

function recordProblem(place, coverage, refs) {
  try {
    if (placeProblem(place) !== null) return "invalidRecord";
    if (isSkipped(place)) return undefined;
    if (refs.has(place.ref)) return "repeatedId";
    refs.add(place.ref);
    return readableCoverage(coverage) && !covers(coverage, place)
      ? "outsideCoverage"
      : undefined;
  } catch {
    return "invalidRecord";
  }
}

async function checkDataset(directory) {
  const manifest = readJson(directory, "manifest.json");
  const problems = new Set(manifestProblems(manifest));
  const digests = [];
  const refs = new Set();
  const sent = { kept: 0, skipped: 0 };
  for await (const batch of batchesOf(directory)) {
    if (batch === null) {
      problems.add("unreadableBatch");
      break;
    }
    if (
      batch.provider !== manifest.provider ||
      batch.release !== manifest.release
    )
      problems.add("otherRelease");
    if (batch.places.length > MAX_IMPORT_BATCH) problems.add("oversizedBatch");
    for (const place of batch.places) {
      const problem = recordProblem(place, manifest.coverage, refs);
      if (problem !== undefined) problems.add(problem);
      sent[place?.skipped === true ? "skipped" : "kept"]++;
    }
    digests.push(await batchDigest(batch.places));
  }
  if (sent.kept === 0) problems.add("empty");
  if (
    digests.length !== manifest.batches ||
    sent.kept !== manifest.kept ||
    sent.skipped !== manifest.skipped
  )
    problems.add("otherCounts");
  else if (
    sent.kept > 0 &&
    (await checksumOf(manifest, digests)) !== manifest.checksum
  )
    problems.add("altered");
  return { manifest, problems: [...problems], digests };
}

export async function validate(directory) {
  const { manifest, problems } = await checkDataset(directory);
  return {
    status: problems.length === 0 ? "valid" : "invalid",
    problems: problems.map((problem) => PROBLEMS[problem]),
    dataset: manifest,
  };
}

async function previewBatch({ provider, release, places }, carried, run) {
  const parts = [];
  let done = 0;
  while (done < places.length) {
    let count = places.length - done;
    let request;
    do {
      const sent = places.slice(done, done + count);
      request = JSON.stringify({
        provider,
        release,
        places: sent,
        now: Date.now(),
        carried: carried.forPlaces(sent),
      });
      if (Buffer.byteLength(request) <= MAX_ARGUMENT_BYTES || count === 1)
        break;
      count = Math.ceil(count / 2);
    } while (true);
    const { next, changed = [], ...part } = await run(request);
    if (!(next >= 1 && next <= count) || part.records.total !== next)
      throw new Error("Partial answer");
    carried.add(changed);
    parts.push(part);
    done += next;
  }
  return parts;
}

function checkBatch({ provider, release, places }, manifest, refs) {
  if (provider !== manifest.provider || release !== manifest.release)
    throw new Error("Batch names another provider or release");
  for (const place of places) {
    if (isSkipped(place)) continue;
    if (refs.has(place.ref)) throw new Error("An id appears twice");
    refs.add(place.ref);
  }
}

export async function preview(directory, run) {
  const { manifest, problems } = await checkDataset(directory);
  const { batches, records, unidentified } = headerOf(manifest);
  const carried = new CarriedRows();
  const refs = new Set();
  const parts = [];
  let batchesRead = 0;
  let failedBatch;
  for await (const batch of batchesOf(directory)) {
    try {
      if (batchesRead === batches) throw new Error("Extra batch");
      checkBatch(batch, manifest, refs);
      parts.push(...(await previewBatch(batch, carried, run)));
      batchesRead++;
    } catch {
      failedBatch = batchesRead + 1;
      break;
    }
  }
  return {
    dataset: manifest,
    ...previewReport(
      { batches, records, unidentified, problems },
      parts,
      batchesRead,
      failedBatch,
    ),
  };
}

export async function checkedDataset(directory) {
  const { manifest, problems, digests } = await checkDataset(directory);
  if (problems.length > 0) {
    const reasons = problems.map((problem) => PROBLEMS[problem]).join("; ");
    throw new Error(`This dataset cannot be imported: ${reasons}`);
  }
  const header = headerOf(manifest);
  const chain = await digestChain(header, digests);
  return {
    header,
    checksum: manifest.checksum,
    first: chain[0],
    async *batches(from) {
      let batch = 0;
      for await (const { places } of batchesOf(directory)) {
        if (batch >= from) yield { batch, places, rest: chain[batch + 1] };
        batch++;
      }
    },
  };
}

function requirePreview(directory, checksum, target) {
  const report = existsSync(join(directory, "preview.json"))
    ? readJson(directory, "preview.json")
    : undefined;
  if (report?.dataset.checksum !== checksum || report.target !== target)
    throw new Error(`Preview this dataset on ${target} first`);
  if (!report.readiness.ready)
    throw new Error("The last preview was not ready. Fix it and preview again");
}

export async function start(directory, { target, call, wait }) {
  const dataset = await checkedDataset(directory);
  requirePreview(directory, dataset.checksum, target);
  const { header, checksum, first } = dataset;
  const run = await call("placeImports:start", { ...header, checksum, first });
  return await drive(run, dataset, call, wait);
}

export async function resume(directory, runId, { call, wait }) {
  const dataset = await checkedDataset(directory);
  const { checksum } = dataset;
  const run = await call("placeImports:resume", { runId, checksum });
  return await drive(run, dataset, call, wait);
}

export async function finish(runId, { call, wait }) {
  const [stored] = await call("placeImports:status", { runId });
  let run = stored;
  if (stored.state === "running")
    run = await call("placeImports:finish", { runId });
  if (stored.state === "finalizing") {
    const { checksum } = stored;
    run = await call("placeImports:resume", { runId, checksum });
  }
  return await drive(run, { batches: () => [] }, call, wait);
}

export async function savePreview(directory, target, run) {
  const report = { target, ...(await preview(directory, run)) };
  writeFileSync(
    join(directory, "preview.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  return report;
}

const numbers = (text) => {
  const fields = text.split(",");
  if (fields.length !== 4 || fields.some((field) => !field.trim())) return {};
  const [west, south, east, north] = fields.map(Number);
  return { west, south, east, north };
};

const EXIT = { failed: 1, usage: 2, stopped: 3 };

const runExit = ({ state }) =>
  ({ completed: 0, failed: EXIT.failed, finalizing: EXIT.failed })[state] ??
  EXIT.stopped;

const COMMANDS = {
  prepare: {
    args: [4],
    offline: true,
    needs: "coverage",
    run: ([provider, release, input, output], { coverage }) =>
      prepare({
        provider,
        release,
        input,
        output,
        coverage: numbers(coverage),
      }),
  },
  validate: {
    args: [1],
    offline: true,
    run: ([directory]) => validate(directory),
    exit: ({ status }) => (status === "valid" ? 0 : EXIT.failed),
  },
  inspect: {
    args: [1],
    offline: true,
    run: ([directory]) => ({
      dataset: readJson(directory, "manifest.json"),
      preview: existsSync(join(directory, "preview.json"))
        ? readJson(directory, "preview.json")
        : null,
    }),
  },
  preview: {
    args: [1],
    run: ([directory], { target, call }) =>
      savePreview(directory, target, (request) => call(PREVIEW, request)),
    exit: ({ status }) => (status === "complete" ? 0 : EXIT.failed),
  },
  start: {
    args: [1],
    writes: true,
    run: ([directory], options) => start(directory, options),
    exit: runExit,
  },
  resume: {
    args: [2],
    writes: true,
    run: ([directory, runId], options) => resume(directory, runId, options),
    exit: runExit,
  },
  finish: {
    args: [1],
    writes: true,
    run: ([runId], options) => finish(runId, options),
    exit: runExit,
  },
  status: {
    args: [0, 1],
    run: ([runId], { call }) =>
      call("placeImports:status", runId === undefined ? {} : { runId }),
  },
  pause: {
    args: [1],
    writes: true,
    run: ([runId], { call }) => call("placeImports:pause", { runId }),
  },
  cancel: {
    args: [1],
    writes: true,
    run: ([runId], { call }) => call("placeImports:cancel", { runId }),
  },
  audit: {
    args: [0],
    run: async (_, { call }) => ({
      imports: await call("placeImports:audit", WHOLE_CATALOG),
      references: await call("placeRefs:audit", WHOLE_CATALOG),
    }),
    exit: ({ imports, references }) =>
      imports.readiness.ready && references.readiness.ready ? 0 : EXIT.failed,
  },
};

function readCommand(argv) {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        coverage: { type: "string" },
        prod: { type: "boolean", default: false },
        "confirm-production": { type: "boolean", default: false },
      },
    });
    const [name, ...args] = positionals;
    const command = Object.hasOwn(COMMANDS, name ?? "")
      ? COMMANDS[name]
      : undefined;
    return command?.args.includes(args.length) &&
      (command.needs === undefined || values[command.needs] !== undefined)
      ? { command, args, values }
      : null;
  } catch {
    return null;
  }
}

async function main(argv) {
  const request = readCommand(argv);
  if (request === null) {
    process.stderr.write(USAGE);
    return EXIT.usage;
  }
  const { command, args, values } = request;
  try {
    const target = command.offline
      ? undefined
      : chooseTarget({
          prod: values.prod,
          confirmed: values["confirm-production"],
          writes: command.writes === true,
        });
    const call = (name, input) => convexCall(name, input, values.prod);
    const result = await command.run(args, { ...values, target, call });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return command.exit?.(result) ?? 0;
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    return EXIT.failed;
  }
}

if (isMainModule(import.meta.url))
  process.exitCode = await main(process.argv.slice(2));
