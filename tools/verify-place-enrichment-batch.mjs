import assert from "node:assert/strict";
import { isMainModule } from "./main-module.mjs";
import {
  apply,
  newRun,
  plan,
  preview,
  review,
} from "./place-enrichment-batch.mjs";
import { setLocalMode } from "./verify-place-enrichment.mjs";
import {
  city,
  convexRows,
  localCall,
  requireLocal,
} from "./verify-place-import.mjs";

const PAGE = "https://verification.example/venue";
const TABLES = [
  "places",
  "placeDetails",
  "placeFieldSources",
  "placeMatchReviews",
  "placeSelections",
];
const WORDS = {
  vibes: ["cozy"],
  occasions: ["date_night"],
  groups: ["couple"],
  dayparts: ["evening"],
};
const weekly = (opens) =>
  [1, 2, 3, 4, 5, 6, 7].map((day) => ({
    day,
    state: "open",
    ranges: [{ opens, closes: opens + 180 }],
  }));
const FACTS = { hours: { weekly: weekly(720) }, reservations: "accepted" };
const VENUES = ["Approved", "Listed", "Unconfirmed", "Locked", "Unreachable"];
const siteOf = (name) => `https://${name.toLowerCase()}-exemplo.invalid/`;

export async function verifyPlaceEnrichmentBatch(deployment) {
  for (const table of [...TABLES, "cities"])
    assert.deepEqual(
      await deployment.rows(table),
      [],
      `${table} is not empty. Use a new local deployment`,
    );
  const failures = [];
  for (const step of [
    () => runSteps(deployment),
    () => deployment.setMode(undefined),
  ])
    try {
      await step();
    } catch (error) {
      failures.push(error.message);
    }
  if (failures.length > 0) throw new Error(failures.join("\n"));
}

async function runSteps({ call, rows, setMode, log }) {
  let steps = 0;
  const passed = (line) => log(`${++steps}. ${line}`);
  const snapshot = async () =>
    Object.fromEntries(
      await Promise.all(
        TABLES.map(async (table) => [table, await rows(table)]),
      ),
    );
  const saved = (outcome) => {
    assert.equal(outcome.kind, "saved", JSON.stringify(outcome));
    return outcome.venue;
  };

  const { cityId } = await call(
    "cityIdentity:seedCity",
    city("Lisbon", 0, "Q990000001"),
  );
  const ids = {};
  for (const [i, name] of VENUES.entries()) {
    const draft = {
      ...{ name: `${name} Exemplo`, cityId, lat: 38.74 + i / 100, lng: -9.14 },
      ...{ address: `Rua Inventada ${i}`, neighborhood: null },
      ...{ postalCode: null, kind: "food", type: null, cuisine: null },
      sourceUrl: PAGE,
    };
    const { confirmation } = await call("placeEditor:previewVenue", { draft });
    let venue = saved(
      await call("placeEditor:createVenue", { draft, confirmation }),
    );
    ids[name] = venue.placeId;
    if (name !== "Unconfirmed")
      venue = saved(
        await call("placeEditor:saveFacts", {
          placeId: venue.placeId,
          revision: venue.revision,
          sourceUrl: siteOf(name),
          facts: { website: { url: siteOf(name), checkedOfficial: true } },
        }),
      );
    if (name === "Approved")
      saved(
        await call("placeEditor:savePlanning", {
          placeId: venue.placeId,
          revision: venue.revision,
          words: WORDS,
          approved: true,
        }),
      );
  }
  passed("Five invented venues are stored, one of them approved for plans");

  let loseAnswer = false;
  let failReread = false;
  let loseRequest = false;
  let facts = FACTS;
  const sent = [];
  const site = async (name, args) => {
    const isRead = name === "placeEnrichmentPage:preview";
    const isWrite = name === "placeEnrichmentPage:apply";
    if (!isRead && !isWrite) return await call(name, args);
    sent.push(args.placeId);
    if (args.placeId === ids.Unreachable) return await call(name, args);
    const now = Date.now();
    if (isRead) {
      const shown = await call("placeEnrichment:plan", {
        ...{ ...args, previewedAt: now, observedAt: now, facts },
      });
      return shown.problem === undefined
        ? { ...shown, url: PAGE, readAt: now, unreadable: [] }
        : shown;
    }
    if (loseRequest) throw new Error("The request was lost");
    if (failReread) return { problem: "fetch_failed" };
    const written = await call("placeEnrichment:write", {
      ...{ ...args, observedAt: now, facts },
    });
    if (loseAnswer) throw new Error("The answer was lost");
    return written;
  };
  const options = { call: site, save: () => {}, wait: async () => {} };
  const start = (wanted = "hours") =>
    newRun({
      ...{
        target: "local",
        cityId,
        facts: wanted,
        staleDays: 90,
        now: Date.now(),
      },
    });

  let run = start();
  let before = await snapshot();
  assert.equal((await plan(run, { ...options, scan: 50 })).stopped, "disabled");
  await setMode("preview");
  assert.equal((await plan(run, { ...options, scan: 50 })).complete, true);
  await setMode(undefined);
  assert.equal((await preview(run, options)).stopped, "disabled");
  assert.deepEqual(await snapshot(), before);
  passed("Without the setting, a run lists nothing and reads nothing");

  await setMode("preview");
  const { staff } = review(run, Date.now());
  assert.deepEqual(
    staff.confirmWebsite.map(({ placeId, problem }) => [placeId, problem]),
    [[ids.Unconfirmed, "no_website"]],
  );
  sent.length = 0;
  const first = await preview(run, options);
  assert.equal(sent[0], ids.Approved);
  assert.ok(!sent.includes(ids.Unconfirmed));
  assert.equal(first.outcomes[ids.Unreachable].outcome, "fetch_failed");
  assert.deepEqual(await snapshot(), before);
  passed(
    "The approved venue is read first, the unconfirmed one is only reported, and one failure stops nothing",
  );

  const names = ["Approved", "Listed", "Locked"].map((name) => ids[name]);
  const confirmed = () => ({
    ...options,
    confirm: review(run, Date.now()).confirmation,
  });
  assert.equal(
    (await apply(run, { ...confirmed(), ids: names })).stopped,
    "disabled",
  );
  await setMode("write");
  await assert.rejects(
    apply(run, { ...options, ids: names, confirm: "0".repeat(64) }),
    /latest review/,
  );
  assert.deepEqual(await snapshot(), before);
  passed("Nothing is written in preview mode or without the review");

  await call("placeProvenance:propose", {
    placeId: ids.Locked,
    source: "editor",
    observedAt: Date.now(),
    groups: [
      {
        field: "hours",
        hours: {
          weekly: [weekly(600)[0]].map(({ day, ranges }) => ({ day, ranges })),
        },
      },
    ],
  });
  const locked = (await rows("placeDetails")).find(
    ({ placeId }) => placeId === ids.Locked,
  );
  const partial = await apply(run, { ...confirmed(), ids: names });
  assert.deepEqual(
    names.map((id) => partial.outcomes[id].outcome),
    ["applied", "applied", "changed_since_preview"],
  );
  assert.deepEqual(
    (await rows("placeDetails")).find(({ placeId }) => placeId === ids.Locked),
    locked,
  );
  passed("An editor's change after the preview stops only that venue");

  before = await snapshot();
  const again = await apply(run, { ...confirmed(), ids: names.slice(0, 2) });
  assert.deepEqual(
    Object.values(again.outcomes).map(({ outcome }) => outcome),
    ["already_applied", "already_applied"],
  );
  assert.deepEqual(await snapshot(), before);
  passed("The same apply again writes nothing");

  await preview(run, { ...options, ids: [ids.Locked] });
  const [shown] = review(run, Date.now()).toReview;
  assert.deepEqual(
    Object.fromEntries(
      shown.groups.map(({ field, outcome }) => [field, outcome]),
    ),
    { hours: "refuse_locked", booking: "change" },
  );
  const venue = run.venues[ids.Locked];
  const [time, digest] = venue.confirmation.split("-");
  venue.confirmation = `${Number(time) - 31 * 60_000}-${digest}`;
  const stale = await call("placeEnrichmentPage:apply", {
    placeId: ids.Locked,
    confirmation: venue.confirmation,
  });
  assert.deepEqual(stale, { problem: "stale_preview" });
  passed(
    "A locked group is explained, and a preview from 31 minutes ago fails",
  );

  await preview(run, { ...options, ids: [ids.Locked] });
  loseAnswer = true;
  await assert.rejects(apply(run, { ...confirmed(), ids: [ids.Locked] }));
  loseAnswer = false;
  before = await snapshot();
  const listed = () =>
    review(run, Date.now()).possiblyWritten.map(({ placeId }) => placeId);
  const unsettled = () =>
    review(run, Date.now()).possiblyWritten.flatMap(({ sent: groups }) =>
      groups.map(({ field }) => field),
    );
  assert.deepEqual(listed(), [ids.Locked]);
  run = JSON.parse(JSON.stringify(run));
  for (const [fails, problem] of [
    [true, "fetch_failed"],
    [false, "changed_since_preview"],
  ]) {
    failReread = fails;
    const retried = await apply(run, { ...confirmed(), ids: [ids.Locked] });
    const { outcome, problem: error } = retried.outcomes[ids.Locked];
    assert.deepEqual([outcome, error], ["possibly_written", problem]);
    assert.deepEqual(listed(), [ids.Locked]);
  }
  assert.deepEqual(await snapshot(), before);
  facts = { dietary: ["vegan"] };
  await preview(run, { ...options, ids: [ids.Locked] });
  assert.deepEqual(unsettled(), ["booking"]);
  loseAnswer = true;
  await assert.rejects(apply(run, { ...confirmed(), ids: [ids.Locked] }));
  loseAnswer = false;
  run = JSON.parse(JSON.stringify(run));
  assert.deepEqual(unsettled(), ["booking", "attributes"]);
  await preview(run, { ...options, ids: [ids.Locked] });
  assert.deepEqual(unsettled(), ["booking"]);
  before = await snapshot();
  facts = { ...FACTS, ...facts };
  await preview(run, { ...options, ids: [ids.Locked] });
  assert.deepEqual(listed(), []);
  const bookingDate = async () =>
    (await rows("placeFieldSources")).find(
      ({ placeId, field }) => placeId === ids.Locked && field === "booking",
    ).observedAt;
  for (const isWritten of [false, true]) {
    const date = await bookingDate();
    [loseRequest, loseAnswer] = [!isWritten, isWritten];
    await assert.rejects(apply(run, { ...confirmed(), ids: [ids.Locked] }));
    [loseRequest, loseAnswer] = [false, false];
    run = JSON.parse(JSON.stringify(run));
    assert.equal((await bookingDate()) > date, isWritten);
    const [{ sent: renewals }] = review(run, Date.now()).possiblyWritten;
    assert.deepEqual(
      renewals.slice(-2).map(({ field, outcome }) => [field, outcome]),
      [
        ["booking", "confirm"],
        ["attributes", "confirm"],
      ],
    );
    await preview(run, { ...options, ids: [ids.Locked] });
    assert.deepEqual(listed(), isWritten ? [] : [ids.Locked]);
  }
  before = await snapshot();
  const fresh = start("all");
  await plan(fresh, { ...options, scan: 50 });
  assert.ok(
    fresh.venues[ids.Locked].groups.every(({ field }) => field !== "booking"),
  );
  assert.deepEqual(review(fresh, Date.now()).possiblyWritten, []);
  assert.deepEqual(await snapshot(), before);
  const kept = (await rows("placeDetails")).find(
    ({ placeId }) => placeId === ids.Locked,
  );
  assert.deepEqual(kept.hours, locked.hours);
  assert.equal(kept.reservations, "accepted");
  assert.deepEqual(kept.dietary, ["vegan"]);
  passed(
    "Lost answers, renewals too, stay listed until each fact is seen stored, and nothing is written twice",
  );

  const url = siteOf("busy");
  let held = null;
  for (let i = 0; i < 10 && held === null; i++)
    held = await call("placeEnrichment:reserveRead", { url });
  assert.ok(held > 0, "Ten quick reads of one site were all allowed");
  passed("Quick reads of one site are held back");

  const next = start();
  await plan(next, { ...options, scan: 50 });
  assert.deepEqual(
    Object.keys(next.venues).sort(),
    [ids.Unconfirmed, ids.Unreachable].sort(),
  );
  assert.ok((await rows("places")).every(({ status }) => status === "catalog"));
  assert.deepEqual(
    (await rows("placeSelections")).map(({ placeId }) => placeId),
    [ids.Approved],
  );
  passed(
    "A new run finds only what is still missing, and nothing was approved or published",
  );
}

if (isMainModule(import.meta.url)) {
  try {
    requireLocal();
    await verifyPlaceEnrichmentBatch({
      call: localCall,
      rows: convexRows,
      setMode: setLocalMode,
      log: (line) => process.stdout.write(`${line}\n`),
    });
    process.stdout.write("The place enrichment batch workflow passed\n");
  } catch (error) {
    process.stderr.write(`FAILED: ${error.message}\n`);
    process.exitCode = 1;
  }
}
