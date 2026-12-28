import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { isMainModule } from "./main-module.mjs";
import { attempt, chooseTarget, convexCall } from "./place-import-run.mjs";
import { explain, readableValues } from "./place-enrichment-report.mjs";

const USAGE = `Usage:
  node tools/place-enrichment-batch.mjs cities <city name>
  node tools/place-enrichment-batch.mjs plan <run file> --city=<city id> [--facts=hours|all] [--stale-days=90] [--scan=200]
  node tools/place-enrichment-batch.mjs plan <run file> [--scan=200]
  node tools/place-enrichment-batch.mjs preview <run file> [--limit=10]
  node tools/place-enrichment-batch.mjs preview <run file> <venue id>...
  node tools/place-enrichment-batch.mjs review <run file>
  node tools/place-enrichment-batch.mjs apply <run file> <venue id>... --confirm=<confirmation>

plan lists a city's venues with missing or old facts, approved venues first. It contacts no site.
preview reads the next venues' confirmed official websites and writes nothing to the catalog.
review shows the values and the staff list from the run file, and calls nothing.
apply writes only the venues you name, and only what the review showed.

It is off by default: PLACE_ENRICHMENT_MODE must be "preview" or "write" on the deployment.
Commands use the deployment that apps/backend is configured for. Production needs --prod, and
preview and apply on production also need --confirm-production.

Exit codes: 0 done, 1 failed, 2 wrong usage, 3 stopped or something is left to do.
`;

const EXIT = { failed: 1, usage: 2, left: 3 };
const VERSION = 1;
const DAY_MS = 24 * 60 * 60 * 1000;
const PREVIEW_MS = 30 * 60 * 1000;
const PAUSE_MS = 2_000;
const PAGE = 20;
const MAX_READS = 20;
const MAX_ATTEMPTS = 3;
const MAX_WAITS = 5;
const MAX_LISTED = 50;

const STOPS = new Set(["disabled", "throttled"]);
const PASSING = new Set([
  "timeout",
  "http_error",
  "fetch_failed",
  "changed_during_read",
]);
const OUTDATED = new Set([
  "stale_preview",
  "stale_reading",
  "changed_since_preview",
  "invalid_confirmation",
]);
const WEBSITE = new Set([
  "no_website",
  "website_not_approved",
  "website_not_supported",
]);
const ANSWERED = new Set([
  "previewed",
  "nothing_to_write",
  "applied",
  "already_applied",
]);
const NEEDED = new Set(["missing", "undated", "stale"]);

export function newRun({ target, cityId, facts, staleDays, now }) {
  return {
    version: VERSION,
    target,
    cityId,
    facts,
    startedAt: now,
    staleBefore: now - staleDays * DAY_MS,
    list: "approved",
    cursor: null,
    counts: { approved: { examined: 0 }, city: { examined: 0 } },
    venues: {},
  };
}

export async function plan(run, { call, save, scan, wait }) {
  let left = scan;
  while (run.list !== "done" && left > 0) {
    const { cityId, list, facts, startedAt, staleBefore, cursor } = run;
    const page = await attempt(
      () =>
        call("placeEnrichment:candidates", {
          ...{ cityId, list, facts, staleBefore, now: startedAt },
          paginationOpts: { numItems: Math.min(PAGE, left), cursor },
        }),
      wait,
    );
    if (page.problem !== undefined) return stopped(page.problem);
    run.city = page.city;
    for (const venue of page.venues) addVenue(run, venue);
    const counts = run.counts[list];
    let seen = page.venues.length;
    for (const [reason, count] of Object.entries(page.skipped)) {
      counts[reason] = (counts[reason] ?? 0) + count;
      seen += count;
    }
    counts.examined += seen;
    left -= Math.max(seen, 1);
    run.cursor = page.isDone ? null : page.continueCursor;
    if (page.isDone) run.list = list === "approved" ? "city" : "done";
    save(run);
  }
  return {
    city: run.city,
    complete: run.list === "done",
    counts: run.counts,
    toRead: queue(run).length,
    staff: staffList(run),
  };
}

function addVenue(run, { placeId, ...venue }) {
  if (Object.hasOwn(run.venues, placeId)) return;
  const readable =
    venue.problem === undefined &&
    venue.groups.some(({ state }) => NEEDED.has(state));
  run.venues[placeId] = {
    ...venue,
    state: readable ? "pending" : "skipped",
    attempts: 0,
  };
}

const stopped = (problem) => ({ stopped: problem, why: explain(problem) });

const urgency = ({ groups, attempts, approved }) => {
  const hours = groups.find(({ field }) => field === "hours")?.state;
  return [
    attempts,
    approved ? 0 : 1,
    hours === "missing" ? 0 : NEEDED.has(hours) ? 1 : 2,
    Math.min(...groups.map(({ observedAt = 0 }) => observedAt)),
  ];
};

export function queue(run) {
  return Object.entries(run.venues)
    .filter(
      ([, { state, attempts }]) =>
        state === "pending" && attempts < MAX_ATTEMPTS,
    )
    .map(([placeId, venue]) => ({ placeId, order: urgency(venue) }))
    .sort((a, b) => {
      const at = a.order.findIndex((value, i) => value !== b.order[i]);
      return at === -1 ? 0 : a.order[at] - b.order[at];
    })
    .map(({ placeId }) => placeId);
}

async function ask(name, args, { call, wait = sleep }) {
  for (let tries = 1; ; tries++) {
    const result = await call(name, args);
    if (result.problem !== "throttled" || tries === MAX_WAITS) return result;
    await wait(result.retryAfterMs);
  }
}

async function eachVenue(run, ids, options, visit) {
  const { wait = sleep } = options;
  const outcomes = {};
  let calls = 0;
  for (const placeId of ids) {
    const venue = run.venues[placeId];
    const outcome = await visit(placeId, venue, async (name, args) => {
      if (calls++ > 0) await wait(PAUSE_MS);
      return await ask(name, args, options);
    });
    if (STOPS.has(outcome)) return { outcomes, ...stopped(outcome) };
    outcomes[placeId] = { name: venue.name, ...reported(venue, outcome) };
    options.save(run);
  }
  return { outcomes };
}

const unansweredBy = ({ unanswered = [] }) => [unanswered].flat();

function keepUnanswered(venue, writes) {
  const left = writes.filter(({ groups }) => groups.length > 0);
  if (left.length > 0) venue.unanswered = left;
  else delete venue.unanswered;
}

const settleGroups = (venue, isSettled) =>
  keepUnanswered(
    venue,
    unansweredBy(venue).map((write) => ({
      ...write,
      groups: write.groups.filter((group) => !isSettled(group, write)),
    })),
  );

function reported(venue, outcome) {
  const fields = unansweredBy(venue).flatMap(({ groups }) =>
    groups.map(({ field }) => field),
  );
  if (fields.length === 0) return { outcome, why: explain(outcome) };
  return ANSWERED.has(outcome)
    ? {
        outcome,
        why: explain(outcome),
        possiblyWritten: [...new Set(fields)],
      }
    : {
        outcome: "possibly_written",
        why: explain("possibly_written"),
        problem: outcome,
        problemWhy: explain(outcome),
      };
}

function requireKnown(run, ids) {
  const unknown = ids.filter((id) => !Object.hasOwn(run.venues, id));
  if (unknown.length > 0)
    throw new Error(`Not in this run: ${unknown.join(", ")}`);
}

export async function preview(run, { ids = [], limit = 10, ...options }) {
  requireKnown(run, ids);
  const chosen =
    ids.length > 0
      ? [...new Set(ids)]
      : queue(run).slice(0, Math.min(limit, MAX_READS));
  const { now = Date.now } = options;
  const visit = async (placeId, venue, send) => {
    const askedAt = now();
    let result;
    try {
      result = await send("placeEnrichmentPage:preview", { placeId });
    } catch (error) {
      venue.state = "pending";
      venue.problem = "call_failed";
      venue.attempts++;
      options.save(run);
      throw error;
    }
    return STOPS.has(result.problem)
      ? result.problem
      : settlePreview(venue, result, askedAt);
  };
  const report = await eachVenue(run, chosen, options, visit);
  return { ...report, toRead: queue(run).length };
}

const wasStored = ({ outcome, proposed }, seen, confirmation) =>
  outcome === "confirm"
    ? seen.observedAt > previewedAtOf(confirmation)
    : isDeepStrictEqual(seen.current, proposed);

function settleSeen(venue, shown, askedAt) {
  settleGroups(venue, (group, { confirmation }) => {
    const seen = shown.groups.find(({ field }) => field === group.field);
    return (
      seen !== undefined &&
      (wasStored(group, seen, confirmation) || askedAt > expiryOf(confirmation))
    );
  });
}

function settlePreview(venue, result, askedAt) {
  const { problem } = result;
  delete venue.shown;
  delete venue.written;
  if (problem !== undefined) {
    const passing = PASSING.has(problem);
    venue.problem = problem;
    venue.state = passing ? "pending" : "skipped";
    if (passing) venue.attempts++;
    return problem;
  }
  const { confirmation, ...shown } = result;
  delete venue.problem;
  settleSeen(venue, shown, askedAt);
  venue.attempts = 0;
  venue.shown = shown;
  venue.state = confirmation === undefined ? "nothing_to_write" : "previewed";
  if (confirmation === undefined) delete venue.confirmation;
  else venue.confirmation = confirmation;
  return venue.state;
}

export function reviewConfirmation(run) {
  const shown = Object.entries(run.venues)
    .filter(([, { confirmation }]) => confirmation !== undefined)
    .map(([placeId, { confirmation }]) => `${placeId} ${confirmation}`)
    .sort();
  return shown.length === 0
    ? undefined
    : createHash("sha256")
        .update([run.target, ...shown].join("\n"))
        .digest("hex");
}

export async function apply(run, { ids, confirm, ...options }) {
  requireKnown(run, ids);
  if (confirm !== reviewConfirmation(run))
    throw new Error(
      "This is not the confirmation of the latest review. Run review again",
    );
  const unread = ids.filter((id) => run.venues[id].confirmation === undefined);
  if (unread.length > 0)
    throw new Error(`Nothing was shown for: ${unread.join(", ")}`);
  const visit = async (placeId, venue, send) => {
    if (venue.state === "applied") return "already_applied";
    if (venue.state !== "previewed") return "needs_preview";
    const { confirmation, shown } = venue;
    const earlier = unansweredBy(venue);
    const wasSent = earlier.some(
      (write) => write.confirmation === confirmation,
    );
    if (!wasSent)
      keepUnanswered(venue, [
        ...earlier,
        {
          confirmation,
          groups: shown.groups
            .filter(({ outcome }) => ["change", "confirm"].includes(outcome))
            .map(({ field, outcome, proposed }) => ({
              field,
              outcome,
              proposed,
            })),
        },
      ]);
    delete venue.problem;
    options.save(run);
    const result = await send("placeEnrichmentPage:apply", {
      placeId,
      confirmation,
    }).catch((error) => {
      throw new Error(
        `${error.message}\n${venue.name} (${placeId}) may already be written. Run review`,
        { cause: error },
      );
    });
    if (result.problem !== undefined && !wasSent)
      keepUnanswered(venue, earlier);
    if (result.problem === undefined)
      settleGroups(
        venue,
        ({ field }, write) =>
          write.confirmation === confirmation || result.written.includes(field),
      );
    if (STOPS.has(result.problem)) {
      options.save(run);
      return result.problem;
    }
    return settleApply(venue, result);
  };
  return await eachVenue(run, [...new Set(ids)], options, visit);
}

function settleApply(venue, { problem, written }) {
  if (problem === undefined) {
    delete venue.problem;
    venue.state = "applied";
    venue.written = written;
    return "applied";
  }
  venue.problem = problem;
  if (OUTDATED.has(problem)) venue.state = "pending";
  else if (!PASSING.has(problem)) venue.state = "skipped";
  return problem;
}

const heading = (placeId, { name, approved, website }) => ({
  placeId,
  name,
  approved,
  ...(website === undefined ? {} : { website }),
});

function staffList(run) {
  const venues = Object.entries(run.venues).sort(
    ([, a], [, b]) => Number(b.approved) - Number(a.approved),
  );
  const because = (chosen) =>
    venues.flatMap(([placeId, venue]) =>
      chosen(venue)
        ? [
            {
              ...heading(placeId, venue),
              problem: venue.problem,
              why: explain(venue.problem),
            },
          ]
        : [],
    );
  const inState = (wanted) =>
    venues.flatMap(([placeId, venue]) =>
      venue.groups
        .filter(({ state }) => state === wanted)
        .map(({ field }) => ({
          ...heading(placeId, venue),
          field,
          why: explain(wanted),
        })),
    );
  const lists = {
    confirmWebsite: because(({ problem }) => WEBSITE.has(problem)),
    settleConflict: inState("conflict"),
    recheckLocked: inState("locked"),
    checkCategory: venues.flatMap(([placeId, venue]) =>
      venue.shown?.category === undefined
        ? []
        : [
            {
              ...heading(placeId, venue),
              ...venue.shown.category,
              why: explain("category"),
            },
          ],
    ),
    otherProblems: because(
      ({ problem }) => problem !== undefined && !WEBSITE.has(problem),
    ),
  };
  const each = (change) =>
    Object.fromEntries(
      Object.entries(lists).map(([name, list]) => [name, change(list)]),
    );
  return {
    totals: each(({ length }) => length),
    ...each((list) => list.slice(0, MAX_LISTED)),
  };
}

export function review(run, now) {
  const shownIn = (wanted) =>
    Object.entries(run.venues)
      .filter(([, { state }]) => state === wanted)
      .map(([placeId, venue]) => ({
        ...heading(placeId, venue),
        read: venue.shown.url,
        ...(venue.confirmation === undefined
          ? {}
          : { minutesLeft: minutesLeft(venue.confirmation, now) }),
        groups: venue.shown.groups.map(
          ({ field, outcome, current, proposed }) => ({
            field,
            outcome,
            why: explain(outcome),
            current: readableValues(current),
            proposed: readableValues(proposed),
          }),
        ),
        unreadable: venue.shown.unreadable,
        rejections: venue.shown.rejections,
      }));
  const confirmation = reviewConfirmation(run);
  return {
    deployment: run.target,
    city: run.city,
    scanComplete: run.list === "done",
    possiblyWritten: Object.entries(run.venues)
      .filter(([, { unanswered }]) => unanswered !== undefined)
      .map(([placeId, venue]) => ({
        ...heading(placeId, venue),
        why: explain("possibly_written"),
        sent: unansweredBy(venue).flatMap(({ groups }) =>
          groups.map(({ field, outcome, proposed }) => ({
            field,
            outcome,
            proposed: readableValues(proposed),
          })),
        ),
        ...(venue.problem === undefined
          ? {}
          : { problem: venue.problem, problemWhy: explain(venue.problem) }),
      })),
    toReview: shownIn("previewed"),
    ...(confirmation === undefined ? {} : { confirmation }),
    nothingToWrite: shownIn("nothing_to_write"),
    applied: Object.entries(run.venues)
      .filter(([, { state }]) => state === "applied")
      .map(([placeId, venue]) => ({
        ...heading(placeId, venue),
        written: venue.written,
      })),
    toRead: queue(run).length,
    staff: staffList(run),
  };
}

const previewedAtOf = (confirmation) => Number(confirmation.split("-")[0]);

const expiryOf = (confirmation) => previewedAtOf(confirmation) + PREVIEW_MS;

const minutesLeft = (confirmation, now) =>
  Math.max(0, Math.floor((expiryOf(confirmation) - now) / 60_000));

export function saveRun(file, run) {
  mkdirSync(dirname(file), { recursive: true });
  const next = `${file}.next`;
  writeFileSync(next, `${JSON.stringify(run, null, 2)}\n`, { mode: 0o600 });
  renameSync(next, file);
}

export function openRun(file, target) {
  const run = JSON.parse(readFileSync(file, "utf8"));
  if (run.version !== VERSION || typeof run.venues !== "object")
    throw new Error(`${file} is not a run file`);
  if (target !== undefined && run.target !== target)
    throw new Error(`This run is for ${run.target}, not ${target}`);
  return run;
}

const within = (text, max) => {
  const value = Number(text);
  return /^\d+$/.test(text) && value >= 1 && value <= max ? value : null;
};

const OPTIONS = {
  cities: [],
  plan: ["city", "facts", "stale-days", "scan"],
  preview: ["limit"],
  review: [],
  apply: ["confirm"],
};
const COMMON = ["prod", "confirm-production"];

export function readCommand(argv) {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        city: { type: "string" },
        facts: { type: "string" },
        "stale-days": { type: "string" },
        scan: { type: "string" },
        limit: { type: "string" },
        confirm: { type: "string" },
        prod: { type: "boolean", default: false },
        "confirm-production": { type: "boolean", default: false },
      },
    });
    const [name, subject, ...ids] = positionals;
    if (!Object.hasOwn(OPTIONS, name ?? "") || !subject) return null;
    const allowed = [...OPTIONS[name], ...COMMON];
    if (!Object.keys(values).every((key) => allowed.includes(key))) return null;
    const { city, facts = "hours", confirm } = values;
    const staleDays = within(values["stale-days"] ?? "90", 730);
    const scan = within(values.scan ?? "200", 1000);
    const limit = within(values.limit ?? "10", MAX_READS);
    const startsWithoutCity =
      city === undefined && (values.facts ?? values["stale-days"]);
    const valid = {
      cities: ids.length === 0,
      plan:
        ids.length === 0 &&
        city !== "" &&
        !startsWithoutCity &&
        ["hours", "all"].includes(facts) &&
        staleDays !== null &&
        scan !== null,
      preview:
        limit !== null &&
        ids.length <= MAX_READS &&
        !(ids.length > 0 && values.limit !== undefined),
      review: ids.length === 0,
      apply: ids.length > 0 && ids.length <= MAX_READS && Boolean(confirm),
    };
    return valid[name]
      ? {
          ...{ name, subject, ids, city, facts, staleDays, scan, limit },
          ...{ confirm, prod: values.prod },
          confirmed: values["confirm-production"],
        }
      : null;
  } catch {
    return null;
  }
}

async function execute(request, target) {
  const { name, subject: file, ids, city, prod } = request;
  const call = (path, args) => convexCall(path, args, prod);
  if (name === "cities")
    return await call("placeEditor:cities", { name: file });
  if (name === "review") return review(openRun(file), Date.now());
  const save = (run) => saveRun(file, run);
  if (name === "plan" && city !== undefined) {
    if (existsSync(file))
      throw new Error(`${file} exists. Leave out --city to continue it`);
    const { facts, staleDays, scan } = request;
    const now = Date.now();
    const run = newRun({ target, cityId: city, facts, staleDays, now });
    return await plan(run, { call, save, scan });
  }
  const run = openRun(file, target);
  const { scan, limit, confirm } = request;
  if (name === "plan") return await plan(run, { call, save, scan });
  return name === "preview"
    ? await preview(run, { ids, limit, call, save })
    : await apply(run, { ids, confirm, call, save });
}

export function exitCode(name, result) {
  if (result.stopped !== undefined) return EXIT.left;
  if (name === "plan") return result.complete ? 0 : EXIT.left;
  if (name === "apply")
    return Object.values(result.outcomes).every(
      ({ outcome, possiblyWritten }) =>
        ["applied", "already_applied"].includes(outcome) &&
        possiblyWritten === undefined,
    )
      ? 0
      : EXIT.left;
  return 0;
}

async function main(argv) {
  const request = readCommand(argv);
  if (request === null) {
    process.stderr.write(USAGE);
    return EXIT.usage;
  }
  const { name, prod, confirmed } = request;
  try {
    const target =
      name === "review"
        ? undefined
        : chooseTarget({
            prod,
            confirmed,
            writes: name === "preview" || name === "apply",
          });
    const result = await execute(request, target);
    process.stdout.write(`${JSON.stringify({ target, result }, null, 2)}\n`);
    return exitCode(name, result);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    return EXIT.failed;
  }
}

if (isMainModule(import.meta.url))
  process.exitCode = await main(process.argv.slice(2));
