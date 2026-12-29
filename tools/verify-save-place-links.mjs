import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { isMainModule } from "./main-module.mjs";
import { BACKEND } from "./place-import-run.mjs";
import { city, convexRows, requireLocal } from "./verify-place-import.mjs";

const TABLES = [
  "users",
  "items",
  "places",
  "savePlaceLinks",
  "restrictedVenues",
];
const RACERS = 20;
export const VENUES = "SAVE_PLACE_VENUES_ENABLED";
const SPOT = { lat: 38.714, lng: -9.145 };
const PRIVATE = "Synthetic private wording";
const WAITS = 60;
const YEAR = 365 * 24 * 60 * 60_000;

export const spot = (name, appleId, north = 0) => ({
  name,
  city: "Lisbon",
  lat: SPOT.lat + north,
  lng: SPOT.lng,
  ...(appleId === undefined ? {} : { appleId }),
});

export const UNPROVEN = "private_note";

export const cafe = (name, appleId, north) => ({
  ...spot(name, appleId, north),
  category: "Cafe",
});

const SHARED_CATEGORIES = new Set(["Cafe", "Hotel", "Store"]);

const confirmed = (places) =>
  places.flatMap(({ name, lat, lng, city: area, appleId, category }) =>
    category === undefined || appleId === UNPROVEN
      ? []
      : [
          {
            pin: { name, lat, lng, city: area },
            venue: {
              appleId,
              category,
              lat,
              lng,
              city: area,
              regions: [],
              streets: [],
            },
          },
        ],
  );

export const letter = (index) => String.fromCharCode(65 + index);

export const savedItem = (userId, title, places, fields = {}) => ({
  userId,
  type: "link",
  status: "ready",
  tags: [],
  searchText: title,
  title,
  cities: ["Lisbon"],
  places: places.map(({ name }) => name),
  placePins: places.filter(({ lat }) => lat !== undefined),
  confirmedPlaces: confirmed(places),
  ...fields,
});

export async function addWithJobs({ rows, addRows }, items) {
  const known = new Set((await rows("items")).map(({ _id }) => _id));
  await addRows("items", items);
  const added = (await rows("items")).filter(({ _id }) => !known.has(_id));
  await addRows(
    "savePlaceLinkJobs",
    added.map(({ _id }) => ({ itemId: _id, attempts: 1, nextAttemptAt: 0 })),
  );
  return added.map(({ _id }) => _id);
}

export function assertShared(venues, links) {
  const refs = venues.map(({ ref }) => ref);
  assert.equal(new Set(refs).size, refs.length);
  for (const { _id, _creationTime, ...fields } of venues)
    assert.deepEqual(Object.keys(fields).sort(), ["provider", "ref"]);
  const refOf = new Map(venues.map(({ _id, ref }) => [_id, ref]));
  for (const { resolution, appleId, category, restrictedVenueId } of links) {
    const isShared =
      resolution === "candidate" &&
      SHARED_CATEGORIES.has(category) &&
      appleId !== UNPROVEN;
    if (isShared) {
      assert.ok(appleId && restrictedVenueId && refOf.has(restrictedVenueId));
      assert.equal(refOf.get(restrictedVenueId), appleId);
    } else {
      assert.equal(restrictedVenueId, undefined);
    }
  }
}

export async function verifySavePlaceLinks({
  call,
  rows,
  addRows,
  turn,
  settle,
  log,
}) {
  for (const table of TABLES)
    assert.deepEqual(
      await rows(table),
      [],
      `${table} is not empty. Use a new local deployment`,
    );
  await turn("false");
  await turn("false", VENUES);
  log("1. The local deployment is empty and links are off");

  await addRows("users", [{ isAnonymous: true }, { isAnonymous: true }]);
  const [ana, ben] = (await rows("users")).map(({ _id }) => _id);
  const now = Date.now();
  await addRows(
    "subscriptions",
    [ana, ben].map((userId) => ({
      userId,
      status: "pro",
      expiresAt: now + YEAR,
      updatedAt: now,
    })),
  );
  let saved = 0;
  const save = async (person, places) => {
    const itemId = await call(
      "items:savePickedPlace",
      {
        operationId: `place:00000000-0000-4000-8000-${String(++saved).padStart(12, "0")}`,
        name: "First name",
        ...SPOT,
        city: "Lisbon",
        address: "Rua Inventada 7",
      },
      person,
    );
    await correct(person, itemId, places);
    return itemId;
  };
  const correct = async (person, itemId, places) => {
    const { version } = await call(
      "placeCorrections:getPlaces",
      { itemId },
      person,
    );
    await call(
      "placeCorrections:savePlaces",
      { itemId, version, places },
      person,
    );
  };
  const linksOf = async (itemId) =>
    (await rows("savePlaceLinks"))
      .filter((link) => link.itemId === itemId)
      .sort((a, b) => a.order - b.order);
  const states = async (itemId) =>
    (await linksOf(itemId)).map(({ key, resolution }) => [key, resolution]);
  const audit = (args = {}) => call("savePlaceLinks:audit", args);

  await save(ana, [spot("Old bar", "I0")]);
  assert.deepEqual(await rows("savePlaceLinks"), []);
  assert.deepEqual(await rows("savePlaceLinkJobs"), []);
  assert.equal(await audit(), null);
  log("2. While off, a save queues and links nothing");

  await turn("true");
  const own = [
    cafe(PRIVATE, "I1"),
    { ...cafe("Synthetic Chain", "I2", 0.02), category: "Hotel" },
    { ...cafe("Synthetic Chain", "I3", 0.04), category: "Store" },
    spot("No identifier"),
  ];
  const tea = [cafe("Synthetic Tea Room", "I1")];
  const mine = await save(ana, own);
  const theirs = await save(ben, tea);
  await save(ben, [cafe("Rose Cottage", UNPROVEN)]);
  await settle();
  assert.deepEqual(await states(mine), [
    ["syntheticprivatewording", "candidate"],
    ["syntheticchain", "candidate"],
    ["noidentifier", "missing_id"],
    ["syntheticchain#2", "candidate"],
  ]);
  assert.deepEqual(await rows("places"), []);
  assert.deepEqual(await rows("restrictedVenues"), []);
  log("3. New saves keep each stop and branch private, and add no venue");

  await turn("true", VENUES);
  assert.equal((await audit()).repairs.repairedSaves, 0);
  assert.deepEqual(await rows("restrictedVenues"), []);
  await turn("false", VENUES);
  for (const [itemId, places] of [
    [mine, own],
    [theirs, tea],
  ]) {
    const { version, pinsVersion } = await call("placePins:toLocate", {
      itemId,
    });
    await call("placePins:storePins", {
      itemId,
      version,
      pinsVersion,
      found: places.filter(({ appleId }) => appleId !== undefined),
      confirmed: confirmed(places).map(({ pin, venue }) => ({
        name: pin.name,
        venue,
      })),
    });
  }
  await settle();
  assert.deepEqual(await rows("restrictedVenues"), []);
  await turn("true", VENUES);
  assert.equal((await audit()).repairs.repairedSaves, 2);
  assertShared(await rows("restrictedVenues"), await rows("savePlaceLinks"));
  assert.equal((await rows("restrictedVenues")).length, 3);
  assert.equal((await audit()).repairs.repairedSaves, 0);
  log("4. Only places that the server confirmed join one record for each id");

  const racers = await addWithJobs(
    { rows, addRows },
    Array.from({ length: RACERS }, (_, index) =>
      savedItem(index % 2 ? ana : ben, `racer ${index}`, [
        cafe(`Racer ${letter(index)}`, "I50"),
        spot("Rua Inventada 9", "I51"),
      ]),
    ),
  );
  await call("savePlaceLinks:recover", {});
  await settle();
  const racedLinks = (await rows("savePlaceLinks")).filter(({ itemId }) =>
    racers.includes(itemId),
  );
  assert.equal(racedLinks.length, 2 * RACERS);
  assertShared(await rows("restrictedVenues"), await rows("savePlaceLinks"));
  const racedRefs = (await rows("restrictedVenues")).map(({ ref }) => ref);
  assert.deepEqual(racedRefs.sort(), ["I1", "I2", "I3", "I50"]);
  log("5. Two accounts saving one id at once share one record");

  const { cityId } = await call("cityIdentity:seedCity", {
    ...city("Lisbon", 0, "Q990000001"),
    ...SPOT,
  });
  const draft = {
    name: "Synthetic Tea Room",
    ...SPOT,
    cityId,
    address: "Rua Inventada 7",
    neighborhood: null,
    postalCode: null,
    kind: "coffee",
    type: null,
    cuisine: null,
    sourceUrl: "https://verification.example/venue",
    appleId: "I1",
  };
  const drafts = [draft, { ...draft, name: "Another Synthetic Name" }];
  const submissions = [];
  for (const each of drafts) {
    const { confirmation } = await call("placeEditor:previewVenue", {
      draft: each,
    });
    submissions.push({ draft: each, confirmation });
  }
  const outcomes = await Promise.all(
    submissions.map((each) => call("placeEditor:createVenue", each)),
  );
  assert.deepEqual(outcomes.map(({ kind }) => kind).sort(), [
    "refused",
    "saved",
  ]);
  const [venue] = await rows("places");
  assert.equal((await rows("places")).length, 1);
  log("6. Two editors at once add the verified venue once");

  assert.equal((await audit()).saves.catalogChangedSaves, 2);
  for (const itemId of [mine, theirs])
    assert.equal((await linksOf(itemId))[0].placeId, venue._id);
  assert.equal((await linksOf(mine))[0].name, PRIVATE);
  await call("savePlaceLinks:sweepVenues", {});
  assertShared(await rows("restrictedVenues"), await rows("savePlaceLinks"));
  assert.ok((await rows("restrictedVenues")).every(({ ref }) => ref !== "I1"));
  log("7. Both people's links move to the venue, and its record goes");

  const before = await rows("savePlaceLinks");
  for (const itemId of [mine, mine, theirs])
    await call("savePlaceLinks:reconcile", { itemId });
  const clean = await audit();
  assert.deepEqual(clean.readiness.blocking, []);
  assert.equal(clean.repairs.repairedSaves, 0);
  assert.equal(clean.saves.unlinkedSaves, 1);
  assert.deepEqual(await rows("savePlaceLinks"), before);
  log("8. A second pass writes nothing, and the audit has no difference");

  await addRows("places", [
    {
      ...spot("Hidden Synthetic Bar", "I4"),
      searchName: "hidden synthetic bar",
      status: "hidden",
      addedAt: 0,
    },
    {
      ...spot("Far Synthetic Bar", "I5", 0.1),
      searchName: "far synthetic bar",
      status: "catalog",
      addedAt: 0,
    },
  ]);
  const mixed = await save(ben, [
    spot("Hidden Synthetic Bar", "I4"),
    spot("Far Synthetic Bar", "I5"),
  ]);
  await settle();
  const [hidden, far] = await linksOf(mixed);
  assert.equal(hidden.resolution, "matched");
  assert.equal(far.reason, "point_conflict");
  const search = async (text) =>
    JSON.stringify(await call("places:searchCatalog", { text }, ben));
  assert.equal(await search("Hidden Synthetic"), "[]");
  assert.equal(await search(PRIVATE), "[]");
  log(
    "9. A hidden venue stays hidden, and conflicting evidence stays unlinked",
  );

  const raced = await save(ana, [spot("Raced", "I6")]);
  await Promise.allSettled([
    correct(ana, raced, [spot("Raced again", "I7")]),
    call("savePlaceLinks:reconcile", { itemId: raced }),
    call("items:deleteItem", { id: raced }, ana),
    call("savePlaceLinks:reconcile", { itemId: raced }),
  ]);
  await settle();
  await call("savePlaceLinks:reconcile", { itemId: raced });
  assert.deepEqual(await linksOf(raced), []);
  log("10. A correction, a deletion and late jobs together leave no link");

  await turn("false");
  await turn("false", VENUES);
  await call("users:deleteCurrentUserAccount", {}, ana);
  for (let i = 0; i < 10; i++)
    await call("users:processAccountDeletion", { userId: ana });
  await call("savePlaceLinks:reconcile", { itemId: mine });
  assert.deepEqual(
    (await rows("users")).map(({ _id }) => _id),
    [ben],
  );
  assert.ok(
    (await rows("savePlaceLinks")).every(({ userId }) => userId === ben),
  );
  assert.deepEqual(await linksOf(theirs), [
    before.find(({ itemId }) => itemId === theirs),
  ]);
  await call("savePlaceLinks:sweepVenues", {});
  assertShared(await rows("restrictedVenues"), await rows("savePlaceLinks"));
  const left = (await rows("restrictedVenues")).map(({ ref }) => ref);
  assert.deepEqual(left, ["I50"]);
  const last = await audit({ readOnly: true });
  assert.deepEqual(last.readiness.blocking, []);
  log("11. Deleting an account removes only what was its own, even while off");
}

const run = promisify(execFile);

async function convex(...args) {
  const { stdout } = await run("pnpm", ["exec", "convex", ...args], {
    cwd: BACKEND,
    maxBuffer: 256 * 1024 * 1024,
  });
  return stdout;
}

export const callAt =
  ({ url, adminKey }) =>
  async (path, args, person) => {
    const identity = {
      subject: `${person}|verification`,
      issuer: "https://convex.test",
      tokenIdentifier: `https://convex.test|${person}`,
    };
    const as =
      person === undefined
        ? adminKey
        : `${adminKey}:${Buffer.from(JSON.stringify(identity)).toString("base64")}`;
    const response = await fetch(`${url}/api/function`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Convex ${as}`,
      },
      body: JSON.stringify({ path, args, format: "json" }),
    });
    const { status, value, errorMessage } = await response.json();
    if (status !== "success")
      throw new Error(`${path}: ${errorMessage ?? response.status}`);
    return value;
  };

export function localDeployment() {
  const file = join(BACKEND, ".convex/local/default/config.json");
  const { ports, adminKey } = JSON.parse(readFileSync(file, "utf8"));
  return { url: `http://127.0.0.1:${ports.cloud}`, adminKey };
}

export const local = {
  rows: convexRows,
  log: (line) => process.stdout.write(`${line}\n`),
  turn: (value, control = "SAVE_PLACE_LINKS_ENABLED") =>
    convex("env", "set", control, value),
  call: (...args) => callAt(localDeployment())(...args),
  async addRows(table, added) {
    const folder = mkdtempSync(join(tmpdir(), "shelvr-links-"));
    try {
      const file = join(folder, "rows.jsonl");
      writeFileSync(file, added.map((row) => JSON.stringify(row)).join("\n"));
      await convex("import", "--table", table, "--append", "-y", file);
    } finally {
      rmSync(folder, { recursive: true });
    }
  },
  async settle() {
    for (let i = 0; i < WAITS; i++) {
      if (convexRows("savePlaceLinkJobs").length === 0) return;
      await sleep(1000);
    }
    throw new Error("A link job never finished");
  },
};

if (isMainModule(import.meta.url)) {
  try {
    requireLocal();
    await verifySavePlaceLinks(local);
    process.stdout.write("The save place links workflow passed\n");
  } catch (error) {
    process.stderr.write(`FAILED: ${error.message}\n`);
    process.exitCode = 1;
  }
}
