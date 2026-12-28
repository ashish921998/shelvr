import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";

const { parseHTML } = createRequire(
  new URL("../apps/backend/package.json", import.meta.url),
)("linkedom");
const HTML = readFileSync(
  new URL("./place-editor/index.html", import.meta.url),
  "utf8",
);
const city = (name) => ({
  cityId: name.toLowerCase(),
  name,
  countryCode: "PT",
});
const LISBON = city("Lisbon");
const PORTO = city("Porto");
const FAILED =
  "The answer did not arrive. Look at the terminal, then load the venue again to see whether it was saved.";
const NO_CITY =
  "Shelvr has no such city. Seed it first: see docs/architecture/place-editor.md.";

const found = (...cities) => ({ result: cities });
const late = [
  ["finds the city", found(LISBON), 200],
  ["finds several cities", found(LISBON, city("Lisbon Falls")), 200],
  ["finds no city", found(), 200],
  ["fails", { error: "failed" }, 500],
];

let pages = 0;

async function open(saved) {
  const { document, window } = parseHTML(HTML);
  const storage = new Map(
    saved === undefined ? [] : [["place-editor-city", saved]],
  );
  const waiting = [];
  const globals = {
    document,
    window,
    location: { hash: "" },
    history: { replaceState() {} },
    sessionStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    },
    fetch: (url, { body }) =>
      new Promise((resolve) => {
        waiting.push({ name: url.slice(5), body: JSON.parse(body), resolve });
      }),
  };
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { value, configurable: true });
  await import(`./place-editor/app.mjs?page=${++pages}`);

  const $ = (id) => document.getElementById(id);
  const answer = async (name, result, { status = 200, of } = {}) => {
    const index = waiting.findIndex(
      (call) =>
        call.name === name && (of === undefined || call.body.name === of),
    );
    assert.notEqual(index, -1, `no ${name} call is waiting`);
    const [{ resolve }] = waiting.splice(index, 1);
    resolve({ ok: status === 200, status, json: async () => result });
    await settle();
  };
  const type = (text) => {
    $("city-name").value = text;
    $("city-name").dispatchEvent(new window.Event("input", { bubbles: true }));
  };
  const page = {
    answer,
    type,
    submit: async (text) => {
      type(text);
      $("city").dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true }),
      );
      await settle();
    },
    connect: () => answer("session", { target: "dev:example", edit: true }),
    ready: () => answer("options", { result: {} }),
    waiting: (name) => waiting.filter((call) => call.name === name),
    saved: () => storage.get("place-editor-city"),
    shown: () => [$("city-name").value, $("city-status").textContent],
  };
  return page;
}

async function opened(saved) {
  const page = await open(saved);
  await page.connect();
  await page.ready();
  return page;
}

async function inPorto() {
  const page = await opened();
  await page.submit("Porto");
  await page.answer("cities", found(PORTO));
  assert.deepEqual(page.shown(), ["Porto", "Porto, PT"]);
  return page;
}

test("the saved city comes back when nobody types", async () => {
  const page = await opened("Lisbon");
  assert.deepEqual(page.shown(), ["", "Looking…"]);
  await page.answer("cities", found(LISBON));
  assert.deepEqual(page.shown(), ["Lisbon", "Lisbon, PT"]);
  assert.equal(page.waiting("listed")[0].body.cityId, LISBON.cityId);
});

test("a city typed before the options load is not replaced by the saved one", async () => {
  const page = await open("Lisbon");
  await page.connect();
  page.type("Porto");
  await page.ready();
  assert.deepEqual(page.waiting("cities"), []);
  assert.deepEqual(page.shown(), ["Porto", ""]);
});

for (const [what, result, status] of late) {
  test(`a restore that ${what} late leaves the typed city alone`, async () => {
    const page = await opened("Lisbon");
    page.type("Porto");
    assert.deepEqual(page.shown(), ["Porto", ""]);
    await page.answer("cities", result, { status });
    assert.deepEqual(page.shown(), ["Porto", ""]);
    assert.deepEqual(page.waiting("listed"), []);
  });

  test(`a lookup that ${what} late leaves the typed city and the active one alone`, async () => {
    const page = await inPorto();
    await page.submit("Lisbon");
    assert.deepEqual(page.shown(), ["Lisbon", "Looking…"]);
    page.type("Braga");
    assert.deepEqual(page.shown(), ["Braga", "Porto, PT"]);
    await page.answer("cities", result, { status });
    assert.deepEqual(page.shown(), ["Braga", "Porto, PT"]);
    assert.equal(page.saved(), "Porto");
  });

  test(`a lookup that ${what} after a newer one is ignored`, async () => {
    const page = await opened();
    await page.submit("Lisbon");
    await page.submit("Porto");
    await page.answer("cities", found(PORTO), { of: "Porto" });
    await page.answer("cities", result, { status, of: "Lisbon" });
    assert.deepEqual(page.shown(), ["Porto", "Porto, PT"]);
    assert.equal(page.saved(), "Porto");
  });
}

for (const [what, result, status, text] of [
  ["no city", found(), 200, NO_CITY],
  ["an error", { error: "failed" }, 500, FAILED],
])
  test(`typing clears ${what} and shows the active city again`, async () => {
    const page = await inPorto();
    await page.submit("Nowhere");
    await page.answer("cities", result, { status });
    assert.deepEqual(page.shown(), ["Nowhere", text]);
    page.type("Lis");
    assert.deepEqual(page.shown(), ["Lis", "Porto, PT"]);
  });
