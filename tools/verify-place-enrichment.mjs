import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { isMainModule } from "./main-module.mjs";
import { BACKEND } from "./place-import-run.mjs";
import { convexRows, localCall, requireLocal } from "./verify-place-import.mjs";

const SITE = "https://casa-exemplo.invalid/";
const PREVIEW = "placeEnrichmentPage:preview";
const TABLES = [
  "places",
  "placeDetails",
  "placeFieldSources",
  "placeFieldExpirations",
  "placeMatchReviews",
];
const DAYS = [1, 2, 3, 4, 5, 6, 7];
const FACTS = {
  hours: {
    weekly: DAYS.map((day) =>
      day === 1
        ? { day, state: "closed" }
        : { day, state: "open", ranges: [{ opens: 1140, closes: 1560 }] },
    ),
    exceptions: [{ date: "2099-12-25", state: "closed" }],
  },
  reservations: "accepted",
};

export async function verifyPlaceEnrichment(deployment) {
  assert.deepEqual(
    await deployment.rows("places"),
    [],
    "This deployment holds places",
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
  const refuses = async (name, args, problem) => {
    const before = await snapshot();
    assert.deepEqual(await call(name, args), { problem });
    assert.deepEqual(await snapshot(), before);
  };

  await call("places:storeCatalog", {
    release: "2026-12-16.0",
    places: [
      {
        overtureId: "enrichment-verification",
        name: "Casa Exemplo",
        city: "Lisbon",
        lat: 38.7101,
        lng: -9.1402,
        kind: "food",
      },
    ],
  });
  const [{ _id: placeId }] = await rows("places");
  const edit = async (group, sourceUrl) =>
    await call("placeProvenance:propose", {
      placeId,
      source: "editor",
      observedAt: Date.now(),
      ...(sourceUrl === undefined ? {} : { sourceUrl }),
      groups: [group],
    });
  const plan = async (facts) => {
    const now = Date.now();
    return await call("placeEnrichment:plan", {
      placeId,
      previewedAt: now,
      observedAt: now,
      facts,
    });
  };
  const outcomes = ({ groups }) =>
    Object.fromEntries(groups.map(({ field, outcome }) => [field, outcome]));
  await edit({ field: "address", timezone: "Europe/Lisbon" });
  passed("One invented venue is stored");

  await refuses(PREVIEW, { placeId }, "disabled");
  passed("Without the setting, nothing is read");

  await setMode("preview");
  await edit({ field: "contact", website: SITE });
  await refuses(PREVIEW, { placeId }, "website_not_approved");
  passed("A locked website that nobody approved is not read");

  await edit({ field: "contact", website: SITE }, SITE);
  await refuses(PREVIEW, { placeId }, "fetch_failed");
  passed("An approved address that cannot exist fails without a write");

  const before = await snapshot();
  const shown = await plan(FACTS);
  assert.deepEqual(outcomes(shown), { hours: "change", booking: "change" });
  assert.deepEqual(await snapshot(), before);
  passed("A plan shows the changes and writes nothing");

  const write = () => ({
    placeId,
    confirmation: shown.confirmation,
    observedAt: Date.now(),
    facts: FACTS,
  });
  await refuses("placeEnrichment:write", write(), "disabled");
  passed("Preview mode does not write");

  await setMode("write");
  assert.deepEqual(await call("placeEnrichment:write", write()), {
    written: ["hours", "booking"],
  });
  const [details] = await rows("placeDetails");
  assert.equal(details.hours.weekly.length, 6);
  assert.equal(details.reservations, "accepted");
  assert.equal(details.website, SITE);
  const [place] = await rows("places");
  assert.equal(place.status, "catalog");
  passed("The confirmed plan is written, and the venue stays unpublished");

  await refuses("placeEnrichment:write", write(), "changed_since_preview");
  passed("The same confirmation does not write twice");

  await edit({ field: "booking", reservations: "required" });
  assert.deepEqual(outcomes(await plan(FACTS)), {
    hours: "confirm",
    booking: "refuse_locked",
  });
  passed("An editor's choice is locked");

  await setMode(undefined);
  await refuses(PREVIEW, { placeId }, "disabled");
  passed("It is off again");
}

export function setLocalMode(mode) {
  const change =
    mode === undefined
      ? ["unset", "PLACE_ENRICHMENT_MODE"]
      : ["set", "PLACE_ENRICHMENT_MODE", mode];
  execFileSync("pnpm", [...["exec", "convex", "env"], ...change], {
    cwd: BACKEND,
    stdio: ["ignore", "ignore", "inherit"],
  });
}

if (isMainModule(import.meta.url)) {
  try {
    requireLocal();
    await verifyPlaceEnrichment({
      call: localCall,
      rows: convexRows,
      setMode: setLocalMode,
      log: (line) => process.stdout.write(`${line}\n`),
    });
    process.stdout.write("The place enrichment workflow passed\n");
  } catch (error) {
    process.stderr.write(`FAILED: ${error.message}\n`);
    process.exitCode = 1;
  }
}
