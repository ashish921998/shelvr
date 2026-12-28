import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  apply,
  exitCode,
  newRun,
  openRun,
  plan,
  preview,
  queue,
  readCommand,
  review,
  saveRun,
} from "./place-enrichment-batch.mjs";
import { explain, readableValues } from "./place-enrichment-report.mjs";

const TOOL = fileURLToPath(
  new URL("./place-enrichment-batch.mjs", import.meta.url),
);
const NOW = Date.UTC(2026, 11, 20, 12);
const SHOWN = {
  url: "https://a.example/",
  unreadable: [],
  rejections: [],
  groups: [{ field: "hours", outcome: "change", current: {}, proposed: {} }],
};
const confirmationOf = (id, round = 0) => `${NOW + round}-${id}`;

const venue = (placeId, state = "missing", other = {}) => ({
  placeId,
  name: `Venue ${placeId}`,
  approved: false,
  groups: [{ field: "hours", state }],
  ...other,
});

function setUp(venues, answers = {}) {
  const calls = [];
  const waits = [];
  const saves = [];
  const pages = { approved: [], city: [venues] };
  const run = newRun({
    target: "dev:test",
    cityId: "c",
    facts: "hours",
    staleDays: 90,
    now: NOW,
  });
  const options = {
    call: async (name, args) => {
      const short = name.split(":")[1];
      if (short === "candidates") {
        const at = Number(args.paginationOpts.cursor ?? 0);
        const list = pages[args.list];
        return {
          city: "Lisbon",
          venues: list[at] ?? [],
          skipped: {},
          isDone: at + 1 >= list.length,
          continueCursor: String(at + 1),
        };
      }
      calls.push(`${short} ${args.placeId}`);
      const queued = answers[`${short} ${args.placeId}`]?.shift();
      if (queued instanceof Error) throw queued;
      if (queued !== undefined) return queued;
      return short === "apply"
        ? { written: ["hours"] }
        : { ...SHOWN, confirmation: confirmationOf(args.placeId) };
    },
    wait: async (ms) => waits.push(ms),
    save: (saved) => saves.push(structuredClone(saved)),
  };
  return { run, options, calls, waits, saves, pages };
}

async function planned(venues, answers) {
  const made = setUp(venues, answers);
  await plan(made.run, { ...made.options, scan: 100 });
  return made;
}

const readAt = (options, minutes) => ({
  ...options,
  call: async (name, args) => {
    const result = await options.call(name, args);
    return result.groups === undefined
      ? result
      : { ...result, readAt: NOW + minutes * 60_000 };
  },
});

const confirm = (run) => review(run, NOW).confirmation;
const outcomes = (report) =>
  Object.fromEntries(
    Object.entries(report.outcomes).map(([id, { outcome }]) => [id, outcome]),
  );

test("commands name a run file, and only apply takes a confirmation", () => {
  const { name, subject, city, facts, staleDays, scan } = readCommand([
    "plan",
    "run.json",
    "--city=c",
  ]);
  assert.deepEqual(
    [name, subject, city, facts, staleDays, scan],
    ["plan", "run.json", "c", "hours", 90, 200],
  );
  assert.equal(readCommand(["preview", "run.json"]).limit, 10);
  assert.ok(readCommand(["plan", "run.json"]));
  assert.ok(readCommand(["apply", "run.json", "a", "--confirm=x"]));
  for (const args of [
    [],
    ["plan"],
    ["plan", "r", "--city="],
    ["plan", "r", "--facts=all"],
    ["plan", "r", "--city=c", "--facts=contact"],
    ["plan", "r", "--city=c", "--stale-days=0"],
    ["plan", "r", "--city=c", "--scan=1001"],
    ["preview", "r", "--limit=21"],
    ["preview", "r", "--limit=1e1"],
    ["preview", "r", "a", "--limit=1"],
    ["preview", "r", "--confirm=x"],
    ["review", "r", "a"],
    ["apply", "r", "--confirm=x"],
    ["apply", "r", "a"],
    ["apply", "r", "a", "--confirm="],
    ["apply", "r", ...Array(21).fill("a"), "--confirm=x"],
    ["publish", "r"],
    ["constructor", "r"],
  ])
    assert.equal(readCommand(args), null, args.join(" "));
});

test("wrong usage and an unconfirmed production stop before any call", () => {
  const run = (...args) =>
    spawnSync(process.execPath, [TOOL, ...args], {
      encoding: "utf8",
      env: { PATH: "", CONVEX_DEPLOYMENT: "dev:somewhere" },
    });
  assert.equal(run("preview").status, 2);
  for (const args of [
    ["preview", "r"],
    ["apply", "r", "a", "--confirm=x"],
  ]) {
    const refused = run(...args, "--prod");
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /needs --confirm-production/);
  }
});

test("a plan is bounded, continues from its cursor and lists a venue once", async () => {
  const { run, options, pages, saves } = setUp([]);
  pages.approved = [[venue("a", "missing", { approved: true })]];
  pages.city = [[venue("b"), venue("a")], [venue("c")]];
  const first = await plan(run, { ...options, scan: 2 });
  assert.equal(first.complete, false);
  assert.equal(exitCode("plan", first), 3);
  assert.deepEqual(Object.keys(run.venues), ["a", "b"]);
  const resumed = saves.at(-1);
  const rest = await plan(resumed, { ...options, scan: 2 });
  assert.equal(rest.complete, true);
  assert.deepEqual(Object.keys(resumed.venues), ["a", "b", "c"]);
  assert.equal(resumed.venues.a.approved, true);
});

test("approved venues come first, then missing hours, then the oldest", async () => {
  const at = (observedAt) => ({
    groups: [{ field: "hours", state: "stale", observedAt }],
  });
  const { run } = await planned([
    venue("newer", "stale", at(9)),
    venue("older", "stale", at(2)),
    venue("missing"),
    venue("approved", "stale", { approved: true, ...at(9) }),
  ]);
  assert.deepEqual(queue(run), ["approved", "missing", "older", "newer"]);
});

test("an unconfirmed, locked or disputed venue is reported and never read", async () => {
  const { run, options, calls } = await planned([
    venue("none", "missing", { problem: "no_website" }),
    venue("unconfirmed", "missing", { problem: "website_not_approved" }),
    venue("locked", "locked"),
    venue("disputed", "conflict"),
  ]);
  await preview(run, options);
  assert.deepEqual(calls, []);
  const { staff } = review(run, NOW);
  const ids = (list) => list.map(({ placeId }) => placeId);
  assert.deepEqual(ids(staff.confirmWebsite), ["none", "unconfirmed"]);
  assert.match(staff.confirmWebsite[1].why, /No editor confirmed/);
  assert.deepEqual(ids(staff.recheckLocked), ["locked"]);
  assert.deepEqual(ids(staff.settleConflict), ["disputed"]);
});

test("a long staff list is cut, approved venues first, and still counted", async () => {
  const problem = "no_website";
  const { run } = await planned([
    ...Array.from({ length: 60 }, (_, i) =>
      venue(`v${i}`, "missing", { problem }),
    ),
    venue("approved", "missing", { problem, approved: true }),
  ]);
  const { staff } = review(run, NOW);
  assert.equal(staff.totals.confirmWebsite, 61);
  assert.equal(staff.confirmWebsite.length, 50);
  assert.equal(staff.confirmWebsite[0].placeId, "approved");
});

test("a preview reads at most its limit, with a pause between sites", async () => {
  const { run, options, calls, waits } = await planned(
    ["a", "b", "c"].map((id) => venue(id)),
  );
  const report = await preview(run, { ...options, limit: 2 });
  assert.deepEqual(calls, ["preview a", "preview b"]);
  assert.deepEqual(waits, [2_000]);
  assert.equal(report.toRead, 1);
  await preview(run, options);
  assert.deepEqual(calls.slice(2), ["preview c"]);
});

test("a throttled read waits as told, and gives up without losing its place", async () => {
  const held = { problem: "throttled", retryAfterMs: 7_000 };
  const once = await planned([venue("a")], { "preview a": [held] });
  assert.deepEqual(outcomes(await preview(once.run, once.options)), {
    a: "previewed",
  });
  assert.deepEqual(once.waits, [7_000]);
  const never = await planned([venue("a"), venue("b")], {
    "preview a": Array(5).fill(held),
  });
  const report = await preview(never.run, never.options);
  assert.equal(report.stopped, "throttled");
  assert.equal(exitCode("preview", report), 3);
  assert.deepEqual(queue(never.run), ["a", "b"]);
  assert.equal(never.run.venues.a.attempts, 0);
});

test("a switched off deployment stops the run at once and changes nothing", async () => {
  const { run, options, calls } = await planned([venue("a"), venue("b")], {
    "preview a": [{ problem: "disabled" }],
  });
  const before = structuredClone(run);
  assert.equal((await preview(run, options)).stopped, "disabled");
  assert.deepEqual(calls, ["preview a"]);
  assert.deepEqual(run, before);
});

test("one failure does not stop the others, and is tried three times at most", async () => {
  const failed = { problem: "timeout" };
  const { run, options, calls } = await planned(
    [venue("a"), venue("b"), venue("c")],
    {
      "preview a": [failed, failed, failed],
      "preview b": [{ problem: "several_venues" }],
    },
  );
  assert.deepEqual(outcomes(await preview(run, options)), {
    a: "timeout",
    b: "several_venues",
    c: "previewed",
  });
  for (let i = 0; i < 4; i++) await preview(run, options);
  assert.equal(calls.filter((call) => call === "preview a").length, 3);
  assert.equal(calls.length, 5);
  assert.deepEqual(
    review(run, NOW).staff.otherProblems.map(({ problem }) => problem),
    ["timeout", "several_venues"],
  );
});

test("a broken call stops, is saved, and the next run starts with the others", async () => {
  const { run, options, saves } = await planned([venue("a"), venue("b")], {
    "preview a": [new Error("no answer")],
  });
  await assert.rejects(preview(run, options), /no answer/);
  assert.deepEqual(queue(saves.at(-1)), ["b", "a"]);
});

test("apply needs the latest review and a venue it showed", async () => {
  const { run, options, calls } = await planned([venue("a"), venue("b")]);
  await preview(run, { ...options, limit: 1 });
  const reviewed = confirm(run);
  await assert.rejects(
    apply(run, { ...options, ids: ["b"], confirm: reviewed }),
    /Nothing was shown for: b/,
  );
  await assert.rejects(
    apply(run, { ...options, ids: ["z"], confirm: reviewed }),
    /Not in this run: z/,
  );
  await preview(run, options);
  await assert.rejects(
    apply(run, { ...options, ids: ["a"], confirm: reviewed }),
    /latest review/,
  );
  assert.ok(calls.every((call) => call.startsWith("preview")));
});

test("only the named venues are applied, and a repeat sends nothing", async () => {
  const { run, options, calls } = await planned([venue("a"), venue("b")]);
  await preview(run, options);
  const request = { ...options, ids: ["a", "a"], confirm: confirm(run) };
  const report = await apply(run, request);
  assert.deepEqual(outcomes(report), { a: "applied" });
  assert.equal(exitCode("apply", report), 0);
  assert.equal(run.venues.b.state, "previewed");
  const sent = calls.length;
  assert.deepEqual(outcomes(await apply(run, request)), {
    a: "already_applied",
  });
  assert.equal(calls.length, sent);
});

test("a partly failed apply can be repeated with the same confirmation", async () => {
  const { run, options, calls } = await planned(
    ["a", "b", "c", "d"].map((id) => venue(id)),
    {
      "apply b": [{ problem: "changed_since_preview" }],
      "apply c": [{ problem: "timeout" }],
      "apply d": [{ problem: "website_not_approved" }],
    },
  );
  await preview(run, options);
  const request = {
    ...options,
    ids: ["a", "b", "c", "d"],
    confirm: confirm(run),
  };
  const report = await apply(run, request);
  assert.deepEqual(outcomes(report), {
    a: "applied",
    b: "changed_since_preview",
    c: "timeout",
    d: "website_not_approved",
  });
  assert.equal(exitCode("apply", report), 3);
  assert.deepEqual(queue(run), ["b"]);
  const sent = calls.length;
  assert.deepEqual(outcomes(await apply(run, request)), {
    a: "already_applied",
    b: "needs_preview",
    c: "applied",
    d: "needs_preview",
  });
  assert.deepEqual(calls.slice(sent), ["apply c"]);
});

test("a stale preview goes back to be read and reviewed again", async () => {
  const { run, options } = await planned([venue("a")], {
    "preview a": [
      { ...SHOWN, confirmation: confirmationOf("a") },
      { ...SHOWN, confirmation: confirmationOf("a", 1) },
    ],
    "apply a": [{ problem: "stale_preview" }],
  });
  await preview(run, options);
  assert.equal(review(run, NOW + 31 * 60_000).toReview[0].minutesLeft, 0);
  const old = confirm(run);
  await apply(run, { ...options, ids: ["a"], confirm: old });
  await preview(run, options);
  assert.notEqual(confirm(run), old);
  await assert.rejects(
    apply(run, { ...options, ids: ["a"], confirm: old }),
    /latest review/,
  );
});

const HOURS = { hours: { weekly: [{ day: 1, ranges: [] }] } };
const OTHER = { hours: { weekly: [{ day: 2, ranges: [] }] } };
const shownWith = (current, proposed, outcome, time = NOW) => ({
  ...SHOWN,
  confirmation: `${time}-a`,
  groups: [{ field: "hours", outcome, current, proposed }],
});

async function interrupted(answers = {}) {
  const made = await planned([venue("a")], {
    "preview a": [shownWith({}, HOURS, "change"), ...(answers.previews ?? [])],
    "apply a": [new Error("cut off"), ...(answers.applies ?? [])],
  });
  const options = readAt(made.options, 1);
  await preview(made.run, options);
  const request = { ...options, ids: ["a"], confirm: confirm(made.run) };
  await assert.rejects(apply(made.run, request), /cut off\n.*may already be/);
  const reload = () => JSON.parse(JSON.stringify(made.saves.at(-1)));
  return { ...made, options, request, reload };
}

const uncertain = (run) =>
  review(run, NOW).possiblyWritten.map(({ placeId, problem }) => [
    placeId,
    problem,
  ]);

test("a lost apply answer is in the review at once and after a reload", async () => {
  const { run, reload } = await interrupted();
  for (const each of [run, reload()]) {
    assert.deepEqual(uncertain(each), [["a", undefined]]);
    const [{ sent }] = review(each, NOW).possiblyWritten;
    assert.equal(sent[0].proposed.hours.Mon, "closed");
  }
});

for (const problem of [
  "fetch_failed",
  "no_data",
  "website_not_approved",
  "changed_since_preview",
  "stale_preview",
])
  test(`a retry that ends in ${problem} keeps the lost answer`, async () => {
    const { request, reload } = await interrupted({ applies: [{ problem }] });
    const resumed = reload();
    const report = await apply(resumed, request);
    assert.equal(report.outcomes.a.outcome, "possibly_written");
    assert.equal(report.outcomes.a.problem, problem);
    assert.equal(exitCode("apply", report), 3);
    assert.deepEqual(uncertain(resumed), [["a", problem]]);
    assert.deepEqual(uncertain(reload()), [["a", problem]]);
  });

test("a stopped retry and failed previews keep the lost answer", async () => {
  const { options, request, reload } = await interrupted({
    applies: [{ problem: "disabled" }],
    previews: [{ problem: "no_data" }, new Error("no answer")],
  });
  assert.equal((await apply(reload(), request)).stopped, "disabled");
  assert.deepEqual(uncertain(reload()), [["a", undefined]]);
  const again = { ...options, ids: ["a"] };
  const report = await preview(reload(), again);
  assert.deepEqual(outcomes(report), { a: "possibly_written" });
  assert.deepEqual(uncertain(reload()), [["a", "no_data"]]);
  await assert.rejects(preview(reload(), again), /no answer/);
  assert.deepEqual(uncertain(reload()), [["a", "call_failed"]]);
});

test("a preview that finds the sent values stored settles it", async () => {
  const { options, reload } = await interrupted({
    previews: [shownWith(HOURS, OTHER, "change")],
  });
  const resumed = reload();
  await preview(resumed, { ...options, ids: ["a"] });
  assert.deepEqual(uncertain(resumed), []);
});

test("a preview that finds other values settles it only once the apply cannot finish", async () => {
  const { options, reload } = await interrupted({
    previews: [
      shownWith({}, HOURS, "change", NOW + 1),
      { ...SHOWN, confirmation: undefined, groups: [] },
      shownWith({}, HOURS, "change", NOW + 2),
    ],
  });
  const resumed = reload();
  const late = { ...readAt(options, 31), ids: ["a"] };
  await preview(resumed, { ...options, ids: ["a"] });
  assert.deepEqual(uncertain(resumed), [["a", undefined]]);
  await preview(resumed, late);
  assert.deepEqual(uncertain(resumed), [["a", undefined]]);
  await preview(resumed, late);
  assert.deepEqual(uncertain(resumed), []);
});

const BOOKING = { reservations: "accepted" };
const DIETS = { dietary: ["vegan"] };
const page = (time, ...groups) => ({
  ...SHOWN,
  confirmation: `${NOW + time}-a`,
  groups: groups.map(([field, current, proposed]) => ({
    ...{ field, current, proposed },
    outcome: current === proposed ? "confirm" : "change",
  })),
});
const sentFields = (run) =>
  review(run, NOW).possiblyWritten.flatMap(({ sent }) =>
    sent.map(({ field }) => field),
  );

async function lostBooking(previews, applies) {
  const made = await planned([venue("a")], {
    "preview a": [page(0, ["booking", {}, BOOKING]), ...previews],
    "apply a": [new Error("cut off"), ...applies],
  });
  const file = { run: made.run };
  const at = (minutes) => ({
    ...readAt(made.options, minutes),
    ids: ["a"],
  });
  const reload = () => {
    file.run = JSON.parse(JSON.stringify(made.saves.at(-1)));
    return file.run;
  };
  const read = async (minutes = 1) => await preview(file.run, at(minutes));
  const write = async () =>
    await apply(file.run, { ...at(1), confirm: confirm(file.run) });
  await read();
  await assert.rejects(write(), /cut off/);
  return { file, reload, read, write };
}

test("two lost applies of different facts are each kept until each is seen", async () => {
  const { file, reload, read, write } = await lostBooking(
    [
      page(1, ["attributes", {}, DIETS]),
      page(2, ["attributes", DIETS, DIETS]),
      page(3, ["attributes", DIETS, DIETS]),
      page(4, ["booking", BOOKING, BOOKING]),
    ],
    [{ problem: "fetch_failed" }, new Error("cut off again")],
  );
  assert.deepEqual(outcomes(await write()), { a: "possibly_written" });
  await read();
  assert.deepEqual(sentFields(reload()), ["booking"]);
  await assert.rejects(write(), /cut off again/);
  assert.deepEqual(sentFields(file.run), ["booking", "attributes"]);
  assert.deepEqual(sentFields(reload()), ["booking", "attributes"]);
  const report = await read();
  assert.deepEqual(report.outcomes.a.possiblyWritten, ["booking"]);
  assert.deepEqual(sentFields(reload()), ["booking"]);
  await read(31);
  assert.deepEqual(sentFields(reload()), ["booking"]);
  await read();
  assert.deepEqual(sentFields(reload()), []);
});

test("an answered apply of other facts leaves the lost one listed", async () => {
  const { file, reload, read, write } = await lostBooking(
    [page(1, ["attributes", {}, DIETS])],
    [{ written: ["attributes"] }],
  );
  await read();
  const report = await write();
  assert.equal(report.outcomes.a.outcome, "applied");
  assert.deepEqual(report.outcomes.a.possiblyWritten, ["booking"]);
  assert.equal(exitCode("apply", report), 3);
  assert.deepEqual(sentFields(file.run), ["booking"]);
  assert.deepEqual(sentFields(reload()), ["booking"]);
});

test("a refused apply of other facts leaves only the lost one listed", async () => {
  const { reload, read, write } = await lostBooking(
    [page(1, ["attributes", {}, DIETS])],
    [{ problem: "no_data" }],
  );
  await read();
  await write();
  assert.deepEqual(sentFields(reload()), ["booking"]);
});

test("a later answered apply of the same facts settles the lost one", async () => {
  const { reload, read, write } = await lostBooking(
    [page(1, ["booking", {}, BOOKING])],
    [{ written: ["booking"] }],
  );
  await read();
  assert.deepEqual(sentFields(reload()), ["booking"]);
  await write();
  assert.deepEqual(sentFields(reload()), []);
});

test("a lost renewal is listed, and equal values alone never settle it", async () => {
  const renewal = (time, observedAt) => ({
    ...page(time, ["booking", BOOKING, BOOKING]),
    groups: [
      {
        ...{ field: "booking", outcome: "confirm", observedAt },
        ...{ current: BOOKING, proposed: BOOKING },
      },
    ],
  });
  const lost = async (...previews) => {
    const { run, options } = await planned([venue("a")], {
      "preview a": [renewal(0, 5), ...previews],
      "apply a": [new Error("cut off")],
    });
    const at = (minutes) => ({
      ...readAt(options, minutes),
      ids: ["a"],
    });
    await preview(run, at(0));
    await assert.rejects(apply(run, { ...at(0), confirm: confirm(run) }));
    const [{ sent }] = review(run, NOW).possiblyWritten;
    assert.deepEqual(sent, [
      { field: "booking", outcome: "confirm", proposed: BOOKING },
    ]);
    return { run, read: (minutes) => preview(run, at(minutes)) };
  };
  const old = await lost(renewal(1, 5), renewal(2, null), renewal(3, 5));
  await old.read(1);
  await old.read(2);
  assert.deepEqual(sentFields(old.run), ["booking"]);
  await old.read(31);
  assert.deepEqual(sentFields(old.run), []);
  const renewed = await lost(renewal(1, NOW + 1));
  await renewed.read(1);
  assert.deepEqual(sentFields(renewed.run), []);
});

test("a computer clock that runs ahead settles nothing", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW + 31 * 60_000 });
  const { reload, read } = await lostBooking(
    [page(1, ["booking", {}, BOOKING]), page(2, ["booking", {}, BOOKING])],
    [],
  );
  await read(1);
  assert.deepEqual(sentFields(reload()), ["booking"]);
  await read(31);
  assert.deepEqual(sentFields(reload()), []);
});

test("an error from before the lost apply is not shown as its own", async () => {
  const { run, options } = await planned([venue("a")], {
    "apply a": [{ problem: "fetch_failed" }, new Error("cut off")],
  });
  await preview(run, options);
  const request = { ...options, ids: ["a"], confirm: confirm(run) };
  await apply(run, request);
  await assert.rejects(apply(run, request));
  assert.deepEqual(uncertain(run), [["a", undefined]]);
});

test("one apply with two groups is settled group by group", async () => {
  const made = await planned([venue("a")], {
    "preview a": [
      page(0, ["booking", {}, BOOKING], ["attributes", {}, DIETS]),
      page(1, ["attributes", DIETS, DIETS]),
    ],
    "apply a": [new Error("cut off")],
  });
  const options = { ...readAt(made.options, 0), ids: ["a"] };
  await preview(made.run, options);
  await assert.rejects(
    apply(made.run, { ...options, confirm: confirm(made.run) }),
  );
  await preview(made.run, options);
  assert.deepEqual(sentFields(made.run), ["booking"]);
});

test("an answered write settles it, and a refused first apply never raises it", async () => {
  const { calls, request, reload } = await interrupted();
  const resumed = reload();
  assert.deepEqual(outcomes(await apply(resumed, request)), { a: "applied" });
  assert.deepEqual(uncertain(resumed), []);
  const sent = calls.length;
  await apply(resumed, request);
  assert.equal(calls.length, sent);
  const refused = await planned([venue("a")], {
    "apply a": [{ problem: "fetch_failed" }],
  });
  await preview(refused.run, refused.options);
  const first = {
    ...refused.options,
    ids: ["a"],
    confirm: confirm(refused.run),
  };
  assert.deepEqual(outcomes(await apply(refused.run, first)), {
    a: "fetch_failed",
  });
  assert.deepEqual(uncertain(refused.run), []);
});

test("a call that returns null prints nothing, and is read as null", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "enrichment-"));
  t.after(() => rmSync(directory, { recursive: true }));
  writeFileSync(join(directory, "pnpm"), "#!/bin/sh\nexit 0\n", {
    mode: 0o755,
  });
  const source = new URL("./place-import-run.mjs", import.meta.url).href;
  const { stdout } = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { convexCall } from ${JSON.stringify(source)};
       console.log(convexCall("a:b", {}) === null);`,
    ],
    { encoding: "utf8", env: { PATH: `${directory}:/usr/bin:/bin` } },
  );
  assert.equal(stdout.trim(), "true");
});

test("a category is listed for staff and never sent", async () => {
  const category = {
    stated: ["Museum"],
    current: "food",
    suggested: "activities",
  };
  const { run, options } = await planned([venue("a")], {
    "preview a": [{ ...SHOWN, groups: [], category }],
  });
  assert.deepEqual(outcomes(await preview(run, options)), {
    a: "nothing_to_write",
  });
  const [listed] = review(run, NOW).staff.checkCategory;
  assert.equal(listed.suggested, "activities");
  assert.match(listed.why, /review only/);
  assert.equal(confirm(run), undefined);
});

test("a run file is private, whole, and tied to its deployment", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "enrichment-"));
  t.after(() => rmSync(directory, { recursive: true }));
  const file = join(directory, "new", "run.json");
  const { run } = setUp([]);
  saveRun(file, run);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(openRun(file, "dev:test"), run);
  assert.throws(() => openRun(file, "production of dev:test"), /is for/);
  writeFileSync(file, "{}");
  assert.throws(() => openRun(file), /not a run file/);
});

test("hours are shown as a person reads them, and every code has words", () => {
  const { hours } = readableValues({
    hours: {
      weekly: [
        { day: 5, ranges: [{ opens: 1140, closes: 1560 }] },
        { day: 6, ranges: [{ opens: 0, closes: 1440 }] },
        { day: 7, ranges: [{ opens: 720, closes: 1440 }] },
      ],
      exceptions: [{ date: "2099-12-25", ranges: [], note: "Christmas" }],
    },
  });
  assert.equal(hours.Mon, "closed");
  assert.equal(hours.Fri, "19:00-02:00 next day");
  assert.equal(hours.Sat, "00:00 for 24 hours");
  assert.equal(hours.Sun, "12:00-00:00");
  assert.equal(hours["2099-12-25"], "closed (Christmas)");
  assert.match(explain("refuse_partial_group"), /leaves out/);
  assert.equal(explain("constructor"), "Not explained here: constructor");
});
