import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isMainModule } from "./main-module.mjs";
import {
  checkedDataset,
  PREVIEW,
  savePreview,
  start,
} from "./place-import.mjs";
import { WHOLE_CATALOG } from "./place-import-run.mjs";
import { merge, resume, settle } from "./place-identity.mjs";
import { execute, preview as previewVisibility } from "./place-visibility.mjs";
import {
  city,
  convexRows,
  dataset,
  feature,
  localCall,
  requireLocal,
} from "./verify-place-import.mjs";
import { searchAs, seedRows } from "./verify-place-visibility.mjs";

const TARGET = "local verification";
const OLDER = "2026-10-21.0";
const RELEASE = "2026-11-18.0";
const NEWER = "2026-12-16.0";
const REASON = "Local verification";
const AREA = { name: "identity", shift: 0 };
const METRES = 1 / 111_195;
const CROWD = 100;
const LINKS = 70;
const LIVE = ["Um", "Dois", "Tres", "Quatro"].map((name, index) => ({
  name: `Hospedaria ${name}`,
  lat: 38.79 + index / 1_000,
  lng: -9.15,
  appleId: `verification-apple-${index}`,
}));
const TABLES = [
  "places",
  "placeProviderRefs",
  "placeFieldSources",
  "placeFieldExpirations",
  "placeMatchReviews",
  "placeDetails",
  "placeImportRuns",
  "placeVisibilityOperations",
  "placeVisibilityChanges",
  "placeReviewDecisions",
  "placeMerges",
  "items",
  "savePlaceLinks",
  "savePlaces",
];
const CATALOG = [
  "places",
  "placeProviderRefs",
  "placeFieldSources",
  "placeFieldExpirations",
  "placeMatchReviews",
];
const AUDITS = [
  "placeMerges:audit",
  "placeVisibility:audit",
  "placeImports:audit",
  "placeRefs:audit",
];

const idOf = (index) => `${AREA.name}-${index}`;
const keepId = (index) => [{ provider: "overture", ref: idOf(index) }];
const reasonsOf = ({ blocks }) => blocks.map(({ reason }) => reason);

function venueAt(index, name, { lat, lng, ...properties }) {
  const row = feature(AREA, index, { names: { primary: name }, ...properties });
  row.geometry.coordinates = [lng, lat].map((at) => Number(at.toFixed(6)));
  return row;
}

const castles = (street) => [
  venueAt(1, "Castelo Sintetico", {
    lat: 38.713,
    lng: -9.13,
    addresses: [{ freeform: street, locality: "Verification City" }],
  }),
  venueAt(2, "Synthetic Castle", { lat: 38.713 + 100 * METRES, lng: -9.13 }),
  venueAt(3, "Castillo Falso", { lat: 38.713 + 200 * METRES, lng: -9.13 }),
];

const venueRows = (street = "Rua do Castelo") => [
  ...castles(street),
  venueAt(10, "Verification Cafe", { lat: 38.73, lng: -9.13 }),
  venueAt(11, "Verification Cafe", { lat: 38.73, lng: -9.13 }),
  venueAt(20, "Star Coffee", { lat: 38.75, lng: -9.13 }),
  venueAt(21, "Star Coffee", { lat: 38.75 + 150 * METRES, lng: -9.13 }),
  venueAt(30, LIVE[0].name, LIVE[0]),
  venueAt(40, "Lonely Kiosk", {
    lat: 38.76,
    lng: -9.13,
    addresses: [{ freeform: "Rua 40", locality: "Unlisted Village" }],
  }),
];

const inTown = (index, name, metres, country) =>
  venueAt(index, name, {
    lat: 38.775 + metres * METRES,
    lng: -9.13,
    addresses: [{ freeform: "Rua 60", locality: "Border Village", country }],
  });

const crowdRows = () =>
  Array.from({ length: CROWD + 1 }, (_, index) =>
    venueAt(1_000 + index, "Common Name", {
      lat: 38.691 + Math.floor(index / 11) * 0.01,
      lng: -9.209 + (index % 11) * 0.01,
    }),
  );

export async function verifyPlaceIdentity({
  call,
  rows,
  seed,
  search,
  log,
  wait,
}) {
  const directory = mkdtempSync(join(tmpdir(), "shelvr-verify-identity-"));
  const options = { target: TARGET, call, wait };
  const snapshot = async (tables = TABLES) => {
    const held = {};
    for (const table of tables)
      held[table] = (await rows(table)).sort((a, b) =>
        a._id.localeCompare(b._id),
      );
    return held;
  };
  const prepared = async (name, release, features) => {
    const output = await dataset(directory, name, release, AREA, features);
    const report = await savePreview(output, TARGET, (request) =>
      call(PREVIEW, request),
    );
    assert.equal(report.readiness.ready, true);
    return output;
  };
  const imported = async (...args) => {
    const run = await start(await prepared(...args), options);
    assert.equal(run.state, "completed");
    return run;
  };
  const refuses = (name, args, message) =>
    assert.rejects(async () => await call(name, args), message);
  const audit = async () => {
    for (const name of AUDITS) {
      const { readiness, scanComplete } = await call(name, WHOLE_CATALOG);
      assert.equal(scanComplete, true, `${name} did not finish`);
      assert.deepEqual(readiness.blocking, [], `${name} found problems`);
      assert.equal(readiness.ready, true, `${name} is not ready`);
    }
  };
  const venue = async (name) => {
    const found = (await rows("places")).filter((row) => row.name === name);
    assert.equal(found.length, 1, `${found.length} venues are named ${name}`);
    return found[0];
  };
  const reviewOf = async (index, reason) => {
    const found = (await rows("placeMatchReviews")).filter(
      (row) =>
        row.ref === idOf(index) &&
        row.reason === reason &&
        row.status === "open",
    );
    assert.equal(found.length, 1, `${found.length} open ${reason} reviews`);
    return found[0]._id;
  };
  const refOf = async (index) =>
    (await rows("placeProviderRefs")).find(({ ref }) => ref === idOf(index));
  const confirmed = async (name, input) => {
    const { confirmation, blocks } = await call(name, input);
    assert.deepEqual(blocks, []);
    assert.ok(confirmation, "The preview confirmed nothing");
    return { ...options, confirm: confirmation, reason: REASON };
  };
  const decide = async (settlement) =>
    await settle(
      settlement,
      await confirmed("placeIdentityReviews:preview", settlement),
    );
  const blockedFor = async (name, input) => {
    const seen = await call(name, input);
    assert.equal(seen.confirmation, undefined);
    return reasonsOf(seen);
  };
  const visibility = async (target) => {
    const { confirmation } = await previewVisibility(target, options);
    assert.ok(confirmation, "The preview confirmed nothing");
    const done = await execute(
      target,
      { confirm: confirmation, reason: REASON },
      options,
    );
    assert.equal(done.state, "completed");
    return done;
  };
  try {
    for (const table of [...TABLES, "cities", "users"])
      assert.deepEqual(
        await rows(table),
        [],
        `${table} is not empty. Use a new local deployment`,
      );
    log("1. The local deployment is empty");

    await call("cityIdentity:seedCity", city("Plain City", 0, "Q990000001"));
    await call("places:store", { city: "Plain City", places: LIVE });
    await seed("users", { name: "Verification Reader" });
    const [{ _id: userId }] = await rows("users");
    const live = await snapshot(["places", "placeProviderRefs"]);
    assert.equal(live.places.length, LIVE.length);
    const liveUnchanged = async () => {
      const now = await snapshot(["places", "placeProviderRefs"]);
      for (const [table, held] of Object.entries(live))
        for (const row of held)
          assert.deepEqual(
            now[table].find(({ _id }) => _id === row._id),
            row,
          );
    };
    const finds = async (name) =>
      (await search(userId, name)).filter((found) => found.name === name)
        .length;
    const { runId } = await imported("first", RELEASE, venueRows());
    await liveUnchanged();
    log("2. Four live venues and one import with duplicates are ready");

    const twin = await reviewOf(11, "provider_conflict");
    const branch = await reviewOf(21, "ambiguous_match");
    const cafe = await venue("Verification Cafe");
    const star = await venue("Star Coffee");
    const before = await snapshot();
    const seen = await call("placeIdentityReviews:inspect", { reviewId: twin });
    assert.deepEqual(
      seen.suggested.map(({ placeId }) => placeId),
      [cafe._id],
    );
    const existing = { reviewId: twin, choice: "existing", placeId: cafe._id };
    assert.deepEqual(
      await blockedFor("placeIdentityReviews:preview", existing),
      ["choose_id"],
    );
    assert.deepEqual(
      reasonsOf(
        await call("placeIdentityReviews:inspect", {
          reviewId: await reviewOf(30, "ambiguous_match"),
        }),
      ),
      ["apple_pending"],
    );
    const wrongKind = await blockedFor("placeIdentityReviews:preview", {
      reviewId: await reviewOf(40, "unknown_city"),
      choice: "new",
    });
    assert.ok(wrongKind.length > 0);
    const wrongVenue = await blockedFor("placeIdentityReviews:preview", {
      reviewId: branch,
      choice: "existing",
      placeId: live.places[0]._id,
    });
    assert.ok(wrongVenue.length > 0);
    assert.deepEqual(await snapshot(), before);
    log(
      "3. Looking and previewing wrote nothing, and unsafe cases are blocked",
    );

    const keep = { ...existing, id: "keep" };
    const ready = await confirmed("placeIdentityReviews:preview", keep);
    await refuses(
      "placeIdentityReviews:settle",
      {
        ...existing,
        id: "replace",
        confirmation: ready.confirm,
        reason: REASON,
      },
      /Preview again/,
    );
    const decision = await settle(keep, ready);
    assert.equal(decision.refState, "retired");
    assert.deepEqual(await settle(keep, ready), decision);
    assert.equal((await rows("placeReviewDecisions")).length, 1);
    assert.equal((await refOf(11)).placeId, cafe._id);
    assert.equal((await refOf(10)).state, "active");
    log("4. One record was settled as an existing venue exactly once");

    const created = await decide({ reviewId: branch, choice: "new" });
    assert.notEqual(created.placeId, star._id);
    assert.equal((await refOf(21)).placeId, created.placeId);
    assert.equal(await finds("Star Coffee"), 2);
    log("5. One record was settled as a new venue, and search finds both");

    await imported("crowd", RELEASE, crowdRows());
    const crowded = (await rows("placeMatchReviews")).find(
      ({ reason, status }) =>
        reason === "incomplete_candidates" && status === "open",
    );
    assert.equal(crowded?.placeIds.length, 5);
    const namesakes = [];
    let cursor = null;
    do {
      const page = await call("placeIdentityReviews:namesakes", {
        reviewId: crowded._id,
        cursor,
        pageSize: 50,
      });
      namesakes.push(...page.venues.map(({ placeId }) => placeId));
      cursor = page.cursor;
    } while (cursor !== null);
    assert.equal(new Set(namesakes).size, CROWD);
    const omitted = namesakes.find((id) => !crowded.placeIds.includes(id));
    await decide({
      reviewId: crowded._id,
      choice: "existing",
      placeId: omitted,
      id: "keep",
    });
    log("6. A crowded review was settled with a venue it did not suggest");

    const [survivor, castle, castillo] = await Promise.all(
      ["Castelo Sintetico", "Synthetic Castle", "Castillo Falso"].map(venue),
    );
    const first = {
      survivorId: castle._id,
      loserId: castillo._id,
      keep: keepId(2),
    };
    const pair = {
      survivorId: survivor._id,
      loserId: castle._id,
      keep: keepId(1),
    };
    const stale = await confirmed("placeMerges:preview", pair);
    const settledCatalog = async (name, release) => {
      await imported(name, release, venueRows("Rua Nova"));
      return await snapshot(CATALOG);
    };
    const settled = await settledCatalog("newer", NEWER);
    assert.deepEqual(await settledCatalog("repeat", NEWER), settled);
    await imported("older", OLDER, venueRows("Rua Velha"));
    assert.deepEqual(await snapshot(CATALOG), settled);
    assert.equal((await refOf(11)).state, "retired");
    assert.equal((await venue("Castelo Sintetico")).address, "Rua Nova");
    log("7. Newer, repeated and older imports respect both answers");

    const unmerged = await snapshot();
    const { keep: _, ...undecided } = pair;
    assert.deepEqual(await blockedFor("placeMerges:preview", undecided), [
      "choose_ids",
    ]);
    for (const wrong of [
      { survivorId: survivor._id, loserId: survivor._id },
      { survivorId: live.places[0]._id, loserId: castle._id },
      { survivorId: castle._id, loserId: live.places[0]._id },
    ])
      assert.ok((await blockedFor("placeMerges:preview", wrong)).length > 0);
    await refuses(
      "placeMerges:start",
      { ...pair, confirmation: stale.confirm, reason: REASON },
      /Preview again/,
    );
    assert.deepEqual(await snapshot(), unmerged);
    log("8. Wrong pairs and an older preview were refused without a write");

    const step = await merge(
      first,
      await confirmed("placeMerges:preview", first),
    );
    assert.equal(step.state, "completed");
    await seed("items", {
      userId,
      type: "link",
      status: "ready",
      tags: [],
      searchText: "",
    });
    const [{ _id: itemId }] = await rows("items");
    await seed(
      "savePlaceLinks",
      ...Array.from({ length: LINKS }, (_, index) => ({
        userId,
        itemId,
        savedAt: index,
        key: `place${index}`,
        order: index,
        name: `Private ${index}`,
        corrected: false,
        sources: [{ kind: "name", index }],
        placeId: castle._id,
        matchedRef: { provider: "overture", ref: idOf(2) },
        resolution: "matched",
        mappingVersion: 1,
        resolvedAt: 1,
      })),
    );
    const { savePlaceLinks: links } = await snapshot(["savePlaceLinks"]);
    assert.equal(links.length, LINKS);
    const ids = await confirmed("placeMerges:preview", pair);
    let progress = await call("placeMerges:start", {
      ...pair,
      confirmation: ids.confirm,
      reason: REASON,
    });
    const { mergeId } = progress;
    while (!progress.results.linksMoved)
      progress = await call("placeMerges:advance", { mergeId });
    assert.equal(progress.state, "links");
    assert.ok(progress.results.linksMoved < LINKS);
    assert.equal(await finds("Synthetic Castle"), 0);
    assert.equal(await finds("Castelo Sintetico"), 1);
    await refuses(
      "placeVisibility:preview",
      { action: "hide", placeIds: [star._id] },
      /has not finished/,
    );
    const late = await checkedDataset(
      await prepared("late", NEWER, [
        venueAt(50, "Verification Late", { lat: 38.77, lng: -9.13 }),
      ]),
    );
    await refuses(
      "placeImports:start",
      { ...late.header, checksum: late.checksum, first: late.first },
      /has not finished/,
    );
    await audit();
    log("9. A merge stopped halfway kept its place and kept others out");

    let lost = false;
    const done = await resume(mergeId, {
      wait,
      call: async (name, args) => {
        const answer = await call(name, args);
        if (lost) return answer;
        lost = true;
        throw new Error("The answer was lost");
      },
    });
    assert.equal(done.state, "completed");
    assert.equal(done.results.linksMoved, LINKS);
    assert.deepEqual((await merge(pair, ids)).mergeId, mergeId);
    assert.equal((await rows("placeMerges")).length, 2);
    assert.deepEqual(
      (await snapshot(["savePlaceLinks"])).savePlaceLinks,
      links.map((link) => ({ ...link, placeId: survivor._id })),
    );
    log("10. The merge resumed and moved every private link exactly once");

    for (const name of ["Synthetic Castle", "Castillo Falso"]) {
      const loser = await venue(name);
      assert.equal(loser.mergedInto, survivor._id);
      assert.equal(loser.status, "hidden");
    }
    for (const index of [2, 3]) {
      const ref = await refOf(index);
      assert.equal(ref.placeId, survivor._id);
      assert.equal(ref.state, "retired");
    }
    assert.equal((await refOf(1)).state, "active");
    log("11. Both duplicates point straight to the survivor, with their ids");

    const merged = await snapshot(CATALOG);
    assert.deepEqual(await settledCatalog("after", NEWER), merged);
    await imported("before", OLDER, venueRows("Rua Velha"));
    assert.deepEqual(await snapshot(CATALOG), merged);
    log("12. Repeated and older imports brought no duplicate back");

    const hide = await visibility({ action: "hide", runId });
    assert.equal((await venue("Castelo Sintetico")).status, "catalog");
    assert.equal((await venue("Verification Cafe")).status, "catalog");
    const { status } = (await rows("places")).find(
      ({ _id }) => _id === star._id,
    );
    assert.equal(status, "hidden");
    await visibility({ action: "restore", restores: hide.operationId });
    assert.deepEqual(await snapshot(["places"]), { places: merged.places });
    log(
      "13. Hiding and restoring the import left both merges and every answer alone",
    );

    const history = await call("placeMerges:status", {
      placeId: survivor._id,
    });
    assert.deepEqual(
      history.map(({ reason }) => reason),
      [REASON],
    );
    assert.doesNotMatch(JSON.stringify(history), /Private/);
    await liveUnchanged();
    await audit();
    log("14. The four live venues never changed and all four audits pass");

    for (const [country, metres, id] of [
      ["PT", 2_000, "Q990000002"],
      ["ES", 150, "Q990000003"],
    ])
      await call(
        "cityIdentity:seedCity",
        city("Border Village", 0, id, {
          countryCode: country,
          lat: 38.775 + metres * METRES,
          lng: -9.13,
          names: [],
        }),
      );
    await imported("border", NEWER, [
      inTown(60, "Border Cafe", 0, "PT"),
      inTown(61, "Border Cafe", 150, "PT"),
      inTown(62, "Border Bar", 0, "ES"),
      inTown(63, "Border Bar", 150, "PT"),
    ]);
    const towns = await rows("cities");
    const portuguese = towns.find(
      ({ wikidataId }) => wikidataId === "Q990000002",
    );
    const placed = await decide({
      reviewId: await reviewOf(61, "ambiguous_match"),
      choice: "new",
    });
    const stored = (await rows("places")).find(
      ({ _id }) => _id === placed.placeId,
    );
    assert.equal(stored.cityId, portuguese._id);
    assert.equal(stored.countryCode, "PT");
    const abroad = await call("placeIdentityReviews:preview", {
      reviewId: await reviewOf(63, "ambiguous_match"),
      choice: "existing",
      placeId: (await venue("Border Bar"))._id,
      id: "keep",
    });
    assert.ok(abroad.warnings.includes("other_city"));
    await liveUnchanged();
    await audit();
    log("15. A settled venue keeps the country that its record names");

    await imported("kinds", NEWER, [
      venueAt(70, "Twin House", { lat: 38.785, lng: -9.13 }),
      venueAt(71, "Twin House", {
        lat: 38.785 + 20 * METRES,
        lng: -9.13,
        taxonomy: { hierarchy: ["lodging", "hotel"] },
      }),
    ]);
    const twins = await call("placeIdentityReviews:preview", {
      reviewId: await reviewOf(71, "provider_conflict"),
      choice: "existing",
      placeId: (await venue("Twin House"))._id,
      id: "keep",
    });
    assert.deepEqual(twins.warnings, ["different_kind"]);
    await liveUnchanged();
    await audit();
    log("16. A hotel that would join a cafe of its name gives a warning");
  } finally {
    rmSync(directory, { recursive: true });
  }
}

if (isMainModule(import.meta.url)) {
  try {
    requireLocal();
    await verifyPlaceIdentity({
      call: localCall,
      rows: convexRows,
      seed: seedRows,
      search: searchAs,
      log: (line) => process.stdout.write(`${line}\n`),
    });
    process.stdout.write("The place identity workflow passed\n");
  } catch (error) {
    process.stderr.write(`FAILED: ${error.message}\n`);
    process.exitCode = 1;
  }
}
