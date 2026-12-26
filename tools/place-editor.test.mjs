import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { request } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createEditor, listen, readOptions } from "./place-editor.mjs";
import {
  explain,
  formatHours,
  InputError,
  parseDay,
  parseHours,
  parsePoint,
  parseRange,
} from "./place-editor/form.mjs";

const TOKEN = "t".repeat(43);
const TOOL = fileURLToPath(new URL("./place-editor.mjs", import.meta.url));
const VERIFY = fileURLToPath(
  new URL("./verify-place-editor.mjs", import.meta.url),
);

const calls = [];
let answer = async () => "done";
let configured = () => "dev:example";
const options = {
  call: (name, args) => {
    calls.push([name, args]);
    return answer();
  },
  target: "dev:example",
  current: () => configured(),
  token: TOKEN,
};
const editing = createEditor({ ...options, edit: true });
const reading = createEditor({ ...options, edit: false });
let origin;
let readOnly;

before(async () => {
  origin = await listen(editing, 0);
  readOnly = await listen(reading, 0);
});
after(() => {
  for (const server of [editing, reading]) {
    server.closeAllConnections();
    server.close();
  }
});
beforeEach(() => {
  calls.length = 0;
  configured = () => "dev:example";
  answer = async () => "done";
});

const send = (url, { method = "POST", headers = {}, body = "{}" } = {}) =>
  new Promise((resolve, reject) => {
    const { origin: from, port, pathname } = new URL(url);
    const sent = {
      Origin: from,
      "Content-Type": "application/json",
      "X-Place-Editor": TOKEN,
      ...headers,
    };
    for (const [key, value] of Object.entries(sent))
      if (value === undefined) delete sent[key];
    const outgoing = request(
      { host: "127.0.0.1", port, path: pathname, method, headers: sent },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () =>
          resolve({
            status: response.statusCode,
            headers: response.headers,
            text: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    outgoing.on("error", reject);
    outgoing.end(method === "GET" ? undefined : body);
  });

test("nothing runs after the configured deployment changes", async () => {
  const changes = [
    () => "dev:another",
    () => {
      throw new Error("This is configured for production");
    },
  ];
  for (const [i, name] of ["venue", "saveFacts"].entries()) {
    configured = changes[i];
    const { status, text } = await send(`${origin}/api/${name}`);
    assert.equal(status, 409);
    assert.deepEqual(JSON.parse(text), { error: "target" });
  }
  assert.deepEqual(calls, []);
});

test("a signed-in page can read and write", async () => {
  for (const name of ["venue", "saveFacts"]) {
    const { status, text } = await send(`${origin}/api/${name}`, {
      body: '{"a":1}',
    });
    assert.equal(status, 200);
    assert.deepEqual(JSON.parse(text), { result: "done" });
  }
  assert.deepEqual(calls, [
    ["placeEditor:venue", { a: 1 }],
    ["placeEditor:saveFacts", { a: 1 }],
  ]);
});

test("every operation refuses a request this page did not send", async () => {
  const names = [
    "session",
    ..."options cities search listed candidates venue previewVenue".split(" "),
    ..."createVenue saveFacts saveReference savePlanning withdraw".split(" "),
  ];
  const refused = [
    [403, { "X-Place-Editor": undefined }],
    [403, { "X-Place-Editor": "" }],
    [403, { "X-Place-Editor": "u".repeat(43) }],
    [403, { "X-Place-Editor": TOKEN.slice(1) }],
    [403, { Origin: undefined }],
    [403, { Origin: "null" }],
    [403, { Origin: "https://attacker.example" }],
    [403, { Host: "attacker.example" }],
    [403, { Host: "127.0.0.1:1" }],
    [415, { "Content-Type": "text/plain" }],
  ];
  for (const name of names)
    for (const [status, headers] of refused) {
      const response = await send(`${origin}/api/${name}`, { headers });
      assert.equal(response.status, status, `${name} ${Object.keys(headers)}`);
    }
  assert.deepEqual(calls, []);
});

test("a read-only editor refuses every write", async () => {
  for (const name of "createVenue saveFacts saveReference savePlanning withdraw".split(
    " ",
  )) {
    const { status, text } = await send(`${readOnly}/api/${name}`);
    assert.equal(status, 403);
    assert.deepEqual(JSON.parse(text), { error: "read_only" });
  }
  assert.deepEqual(calls, []);
  assert.equal((await send(`${readOnly}/api/venue`)).status, 200);
});

test("only the editor's own functions can be called", async () => {
  for (const name of ["store", "constructor", "placeEditor:venue", "../x"])
    assert.equal((await send(`${origin}/api/${name}`)).status, 404);
  assert.equal(
    (await send(`${origin}/api/venue`, { method: "GET" })).status,
    405,
  );
  assert.deepEqual(calls, []);
});

test("a body must be one small JSON object", async () => {
  for (const body of ["", "[]", "null", "{", `{"a":"${"x".repeat(70_000)}"}`])
    assert.equal(
      (await send(`${origin}/api/venue`, { body })).status,
      400,
      body.slice(0, 10),
    );
  assert.deepEqual(calls, []);
});

test("a failed call tells the page nothing about the deployment", async () => {
  answer = async () => {
    throw new Error("deploy key prod:example|secret");
  };
  const { status, text } = await send(`${origin}/api/venue`);
  assert.equal(status, 502);
  assert.equal(text, '{"error":"failed"}');
});

test("the page loads without the token and holds no secret", async () => {
  for (const path of ["/", "/app.mjs", "/form.mjs", "/style.css"]) {
    const { status, headers, text } = await send(`${origin}${path}`, {
      method: "GET",
      headers: { "X-Place-Editor": undefined },
    });
    assert.equal(status, 200);
    assert.match(headers["content-security-policy"], /default-src 'none'/);
    assert.equal(headers["cache-control"], "no-store");
    assert.ok(!text.includes(TOKEN));
    assert.doesNotMatch(text, /innerHTML|insertAdjacentHTML|document\.write/);
  }
  assert.equal(
    (
      await send(`${origin}/`, {
        method: "GET",
        headers: { Host: "a.example" },
      })
    ).status,
    403,
  );
  assert.equal(
    (await send(`${origin}/../package.json`, { method: "GET" })).status,
    404,
  );
});

const runTool = (script, args, env) =>
  spawnSync(process.execPath, [script, ...args], {
    encoding: "utf8",
    env: {
      PATH: "",
      CONVEX_DEPLOY_KEY: "",
      CONVEX_DEPLOYMENT_TOKEN: "",
      CONVEX_SELF_HOSTED_URL: "",
      ...env,
    },
  });

test("editing is off by default, and production needs every flag", () => {
  assert.equal(readOptions([]).edit, false);
  assert.equal(readOptions(["--port=80"]), null);
  assert.equal(readOptions(["--port=5000"]).port, 5000);
  assert.equal(readOptions(["--host=0.0.0.0"]), null);
  const dev = { CONVEX_DEPLOYMENT: "dev:example" };
  const unconfirmed = runTool(TOOL, ["--prod", "--edit"], dev);
  assert.equal(unconfirmed.status, 1);
  assert.match(unconfirmed.stderr, /--confirm-production/);
  const configured = runTool(TOOL, [], { CONVEX_DEPLOYMENT: "prod:example" });
  assert.equal(configured.status, 1);
  assert.match(configured.stderr, /Pass --prod/);
  assert.equal(runTool(TOOL, ["--unknown"], dev).status, 2);
});

test("the local verification refuses every other deployment", () => {
  for (const env of [
    { CONVEX_DEPLOYMENT: "dev:example" },
    { CONVEX_DEPLOYMENT: "prod:example" },
    { CONVEX_DEPLOYMENT: "" },
    { CONVEX_DEPLOYMENT: "local:x", CONVEX_DEPLOY_KEY: "prod:example|secret" },
  ]) {
    const { status, stdout, stderr } = runTool(VERIFY, [], env);
    assert.equal(status, 1);
    assert.equal(stdout, "");
    assert.match(stderr, /only runs on a local Convex deployment/);
    assert.doesNotMatch(stderr, /secret/);
  }
});

test("hours are read as they are written", () => {
  assert.deepEqual(parseDay(" 12:00 - 15:00, 19:00–02:00 ", "Monday"), [
    { opens: 720, closes: 900 },
    { opens: 1140, closes: 1560 },
  ]);
  assert.deepEqual(parseDay("00:00-24:00", "Monday"), [
    { opens: 0, closes: 1440 },
  ]);
  assert.deepEqual(parseDay("18:00-00:00", "Monday"), [
    { opens: 1080, closes: 1440 },
  ]);
  assert.deepEqual(parseDay("Closed", "Monday"), []);
  for (const line of [
    "",
    "9-5",
    "25:00-26:00",
    "09:00",
    "09:00-09:00",
    "09:00-33:01",
    "x",
  ])
    assert.throws(() => parseDay(line, "Monday"), InputError, line);
});

test("a full day that starts after midnight survives being saved", () => {
  const hours = {
    weekly: [{ day: 1, ranges: [{ opens: 60, closes: 1500 }] }],
  };
  assert.equal(formatHours(hours)[0], "01:00-25:00");
  assert.deepEqual(parseHours(formatHours(hours)), hours);
});

test("hours survive being shown and saved again", () => {
  const lines = [
    "closed",
    "09:00-17:30",
    "00:00-24:00",
    "18:00-02:00",
    "12:00-15:00, 19:00-23:00",
    "closed",
    "18:00-24:00",
  ];
  const exceptions = [{ date: "2027-01-01", ranges: [] }];
  const hours = parseHours(lines, exceptions);
  assert.deepEqual(hours.exceptions, exceptions);
  assert.deepEqual(formatHours(hours), lines);
  assert.deepEqual(parseHours(formatHours(hours), exceptions), hours);
  assert.deepEqual(formatHours(undefined), Array(7).fill(""));
});

test("points and ranges are read or refused with a reason", () => {
  assert.deepEqual(parsePoint("38.7223, -9.1393"), {
    lat: 38.7223,
    lng: -9.1393,
  });
  for (const text of ["", "38.7", "38.7, x", "1, 2, 3"])
    assert.throws(() => parsePoint(text), InputError);
  assert.equal(parseRange("", " ", "Cost"), null);
  assert.deepEqual(parseRange("0", "12.5", "Cost"), { min: 0, max: 12.5 });
  assert.throws(() => parseRange("5", "", "Cost"), InputError);
  assert.equal(explain("something_new"), "something_new");
});
