import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { isMainModule } from "./main-module.mjs";
import { BACKEND } from "./place-import-run.mjs";
import { requireLocal } from "./verify-place-import.mjs";
import {
  cafe,
  local,
  localDeployment,
  savedItem,
  spot,
} from "./verify-save-place-links.mjs";

const TABLES = ["users", "items", "savePlaceReverifyRuns", "savePlaceLinks"];
const UNTOUCHED = ["places", "savePlaceLinks", "restrictedVenues"];
export const REVERIFY = "SAVE_PLACE_REVERIFY_ENABLED";
const PRIVATE = "Synthetic private wording";
const MODULES = join(BACKEND, "../../node_modules");
const APPLE = "https://maps-api.apple.com";
const DENSE_PLACES = 30;
const CANARY = 5;
const WAITS = 240;
const PAGE_SIZES = [undefined, 100, 1];

const letters = (index) =>
  String.fromCharCode(65 + (index % 26), 97 + Math.floor(index / 26));

const towns = Array.from(
  { length: DENSE_PLACES },
  (_, index) => `Town ${letters(index)}x`,
);

const history = (userId, title, places, fields = {}) => ({
  ...savedItem(userId, title, places),
  confirmedPlaces: undefined,
  ...fields,
});

function denseSave(userId, index) {
  const pins = towns.map((city, at) => ({
    ...cafe(`Garden ${letters(at)}x ${letters(index)}x`, `D${index}.${at}`),
    city,
  }));
  const labels = pins.map(({ name, city }) => `${name}, ${city}`);
  return history(userId, `Dense ${index}`, pins, {
    cities: towns,
    places: labels,
    intents: labels.map((value) => ({
      kind: "open_maps",
      label: "Map",
      value,
    })),
  });
}

const ordinarySave = (userId, index) =>
  history(
    userId,
    `Ordinary ${index}`,
    Array.from({ length: (index % 4) + 1 }, (_, at) =>
      cafe(`Bistro ${letters(index)}x ${letters(at)}x`, `O${index}.${at}`),
    ),
  );

const placeReply = ({ appleId, name, city, lat, lng }) => ({
  id: appleId,
  name,
  coordinate: { latitude: lat, longitude: lng },
  country: "Portugal",
  structuredAddress: { locality: city },
});

export function fakeApple() {
  const venues = new Map();
  const sent = [];
  const during = new Map();
  let refuses = false;
  const know = (places) => {
    for (const place of places) venues.set(place.appleId, place);
  };
  const reply = async (href) => {
    const { pathname, searchParams } = new URL(href);
    sent.push(decodeURIComponent(`${pathname}?${searchParams}`));
    if (pathname === "/v1/token")
      return { status: 200, body: { accessToken: "synthetic" } };
    if (refuses) return { status: 403, body: {} };
    if (pathname === "/v1/search") {
      const query = searchParams.get("q") ?? "";
      const results = [...venues.values()]
        .filter(({ name }) => query.startsWith(`${name},`))
        .map((place) => ({
          ...placeReply(place),
          poiCategory: place.category,
        }));
      return { status: 200, body: { results } };
    }
    const id = decodeURIComponent(pathname.replace("/v1/place/", ""));
    const event = during.get(id);
    during.delete(id);
    await event?.();
    return venues.has(id)
      ? { status: 200, body: placeReply(venues.get(id)) }
      : { status: 404, body: {} };
  };
  return {
    know,
    reply,
    sent,
    during,
    refuse: (value) => {
      refuses = value;
    },
  };
}

export async function verifySavePlaceReverify({
  call,
  rows,
  addRows,
  turn,
  rest,
  log,
  apple,
  dense = 30,
  ordinary = 576,
}) {
  for (const table of TABLES)
    assert.deepEqual(
      await rows(table),
      [],
      `${table} is not empty. Use a new local deployment`,
    );
  const run = (name, args = {}) => call(`savePlaceReverify:${name}`, args);
  const approved = { approved: true };
  const saveOf = async (title) =>
    (await rows("items")).find((item) => item.title === title);
  const evidenceOf = async (title) =>
    ((await saveOf(title)).confirmedPlaces ?? []).map(
      ({ venue }) => venue.appleId,
    );

  await turn("false", REVERIFY);
  await addRows("users", [{ isAnonymous: true }, { isAnonymous: true }]);
  const [ana, ben] = (await rows("users")).map(({ _id }) => _id);
  const good = cafe("Rose Tea Room", "R1");
  const renamed = cafe("Tulip Tea Room", "R2");
  const twin = cafe("Daisy Tea Room", "R3");
  const edited = cafe("Lily Tea Room", "R4");
  const leaving = cafe("Iris Tea Room", "R5");
  const block = denseSave(ana, 0);
  const secrets = cafe(PRIVATE, "R6");
  await addRows("items", [
    history(ana, "Good", [good]),
    history(ana, "Renamed", [renamed]),
    history(ana, "Twin", [twin]),
    history(ana, "Private", [secrets]),
    history(ana, "No category", [spot("Fern Tea Room", "R7")]),
    history(ana, "No identifier", [spot("Moss Tea Room")]),
    history(ana, "Corrected", [cafe("Reed Tea Room", "R8")], {
      placesEdited: true,
    }),
    history(ana, "Edited", [edited]),
    block,
    history(ben, "Leaving", [leaving]),
  ]);
  apple.know([
    good,
    { ...renamed, name: "Tulip Tea Room North" },
    twin,
    { ...twin, appleId: "R3b", lat: twin.lat + 0.001 },
    { ...secrets, name: "Synthetic public name" },
    edited,
    leaving,
    ...block.placePins,
  ]);
  const before = await rows("items");
  const estimate = await run("preview");
  assert.equal(estimate.scanComplete, true);
  assert.equal(estimate.saves.places_eligible, 6 + DENSE_PLACES);
  assert.equal(estimate.saves.places_category_missing, 1);
  assert.equal(estimate.saves.saves_corrected, 1);
  await assert.rejects(run("start", { ...approved, maxCalls: 100 }));
  assert.deepEqual(apple.sent, []);
  assert.deepEqual(await rows("items"), before);
  log("1. While off, the estimate counts and nothing calls Apple");

  await turn("true", REVERIFY);
  await assert.rejects(run("start", { maxCalls: 100 }));
  apple.during.set("R4", () =>
    call("savePlaceReverify:pause", {}).then(() => undefined),
  );
  await run("start", { ...approved, maxCalls: 40 });
  const interrupted = await rest();
  assert.equal(interrupted.pause, "operator");
  assert.equal(interrupted.places, CANARY - 1);
  assert.deepEqual(await evidenceOf("Edited"), []);
  await run("resume", approved);
  const canary = await rest();
  assert.equal(canary.pause, "canary");
  assert.equal(canary.places >= CANARY, true);
  assert.equal(canary.calls <= 40, true);
  log(
    "2. A pause stops the next call, and the first few places end in a pause",
  );

  assert.deepEqual(await evidenceOf("Good"), ["R1"]);
  for (const title of ["Renamed", "Twin", "Private"])
    assert.deepEqual(await evidenceOf(title), []);
  await run("resume", approved);
  assert.equal((await rest()).pause, "call_limit");
  assert.equal(apple.sent.length <= 40, true);
  log("3. The run stops before it would pass its call limit");

  apple.refuse(true);
  await run("resume", { ...approved, maxCalls: 400 });
  assert.equal((await rest()).pause, "refused");
  apple.refuse(false);
  assert.deepEqual(await evidenceOf("Dense 0"), []);
  log("4. The run pauses at once when Apple refuses it");

  apple.during.set("R5", () => call("users:deleteCurrentUserAccount", {}, ben));
  await run("resume", approved);
  const finished = await rest();
  assert.equal(finished.state, "finished");
  assert.equal((await evidenceOf("Dense 0")).length, DENSE_PLACES);
  const left = (await rows("items")).filter(({ userId }) => userId === ben);
  assert.ok(left.every(({ confirmedPlaces }) => !confirmedPlaces?.length));
  assert.equal(apple.sent.filter((path) => path.includes("Iris")).length, 0);
  log("5. A dense save is confirmed, and an account being deleted is not");

  const kept = ({ confirmedPlaces: _, ...save }) => save;
  const mine = (saves) =>
    saves.filter(({ userId }) => userId === ana).map(kept);
  assert.deepEqual(mine(await rows("items")), mine(before));
  for (const table of UNTOUCHED) assert.deepEqual(await rows(table), []);
  assert.equal(
    apple.sent.some((path) => path.includes("private")),
    false,
  );
  assert.equal(finished.calls <= finished.maxCalls, true);
  log("6. Only private evidence changed, and no person's wording was sent");

  const calls = apple.sent.length;
  await turn("false", REVERIFY);
  await addRows(
    "items",
    Array.from({ length: ordinary }, (_, index) => ordinarySave(ana, index)),
  );
  await addRows(
    "items",
    Array.from({ length: dense }, (_, index) => denseSave(ana, index + 1)),
  );
  for (const name of [
    "savePlaceBackfill:preview",
    "savePlaceReverify:preview",
  ]) {
    const reports = [];
    for (const pageSize of PAGE_SIZES) {
      const { pages: _, ...report } = await call(
        name,
        pageSize === undefined ? {} : { pageSize },
      );
      reports.push(report);
    }
    assert.equal(reports[0].scanComplete, true);
    assert.equal(reports[0].saves.saves >= ordinary + dense, true);
    for (const report of reports) assert.deepEqual(report, reports[0]);
  }
  assert.equal(apple.sent.length, calls);
  log("7. Both previews read dense saves, with one answer at every page size");
}

const run = promisify(execFile);

async function push({ url, adminKey }, origin) {
  const folder = mkdtempSync(join(tmpdir(), "shelvr-reverify-"));
  try {
    for (const name of ["convex", "package.json", "tsconfig.json"])
      cpSync(join(BACKEND, name), join(folder, name), { recursive: true });
    symlinkSync(MODULES, join(folder, "node_modules"));
    const file = join(folder, "convex/model/appleMaps.ts");
    const source = readFileSync(file, "utf8");
    assert.equal(source.split(APPLE).length, 2);
    writeFileSync(file, source.replace(APPLE, origin));
    const env = {
      ...process.env,
      CONVEX_SELF_HOSTED_URL: url,
      CONVEX_SELF_HOSTED_ADMIN_KEY: adminKey,
    };
    delete env.CONVEX_DEPLOYMENT;
    await run(
      process.execPath,
      [
        join(MODULES, "convex/bin/main.js"),
        "dev",
        "--once",
        "--typecheck",
        "disable",
        "--codegen",
        "disable",
      ],
      { cwd: folder, env, maxBuffer: 64 * 1024 * 1024 },
    );
  } finally {
    rmSync(folder, { recursive: true });
  }
}

async function syntheticKey() {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const key = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
  return Buffer.from(key).toString("base64");
}

export async function rehearse(deployment, tools = local) {
  const apple = fakeApple();
  const server = createServer(async (request, response) => {
    const { status, body } = await apple.reply(`${APPLE}${request.url}`);
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(body));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const keys = {
    APPLE_MAPS_PRIVATE_KEY: await syntheticKey(),
    APPLE_MAPS_KEY_ID: "SYNTHETIC",
    APPLE_MAPS_TEAM_ID: "SYNTHETIC",
  };
  try {
    await push(deployment, `http://127.0.0.1:${server.address().port}`);
    for (const [name, value] of Object.entries(keys))
      await tools.turn(value, name);
    await verifySavePlaceReverify({
      ...tools,
      apple,
      async rest() {
        for (let i = 0; i < WAITS; i++) {
          const status = await tools.call("savePlaceReverify:status", {});
          if (status.state !== "running") return status;
          await sleep(250);
        }
        throw new Error("The re-verification never stopped");
      },
    });
  } finally {
    server.close();
    for (const name of Object.keys(keys)) await tools.turn("", name);
    await push(deployment, APPLE);
  }
}

if (isMainModule(import.meta.url)) {
  try {
    requireLocal();
    await rehearse(localDeployment());
    process.stdout.write("The save place re-verification workflow passed\n");
  } catch (error) {
    process.stderr.write(`FAILED: ${error.message}\n`);
    process.exitCode = 1;
  }
}
