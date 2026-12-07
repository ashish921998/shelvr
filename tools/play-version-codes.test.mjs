import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createVerify, generateKeyPairSync } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT = fileURLToPath(
  new URL("../apps/android/tools/play-version-codes.mjs", import.meta.url),
);
const API =
  "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/app.shelvr.save";
const TOKEN_URI = "https://oauth2.example.test/token";
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const KEY = Buffer.from(
  JSON.stringify({
    client_email: "release@example.test",
    token_uri: TOKEN_URI,
    private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
  }),
).toString("base64");

const STUB = `
import { writeFileSync } from "node:fs";
const routes = JSON.parse(process.env.STUB_ROUTES);
const calls = [];
process.on("exit", () => writeFileSync(process.env.STUB_LOG, JSON.stringify(calls)));
globalThis.fetch = async (url, init = {}) => {
  const call = {
    route: \`\${init.method ?? "GET"} \${url}\`,
    body: init.body === undefined ? undefined : String(init.body),
    authorization: init.headers?.authorization,
  };
  calls.push(call);
  const reply = routes[call.route] ?? { status: 404 };
  const status = reply.status ?? 200;
  return new Response(status === 204 ? null : JSON.stringify(reply.body ?? {}), { status });
};
`;

function routes(overrides = {}) {
  return {
    [`POST ${TOKEN_URI}`]: { body: { access_token: "t1" } },
    [`POST ${API}/edits`]: { body: { id: "e1" } },
    [`GET ${API}/edits/e1/bundles`]: {
      body: { bundles: [{ versionCode: 40 }, { versionCode: 7 }] },
    },
    [`GET ${API}/edits/e1/apks`]: { body: { apks: [{ versionCode: "52" }] } },
    [`DELETE ${API}/edits/e1`]: { status: 204 },
    ...overrides,
  };
}

function run(stubRoutes, key = KEY) {
  const dir = mkdtempSync(join(tmpdir(), "play-codes-"));
  try {
    const stub = join(dir, "stub.mjs");
    const log = join(dir, "calls.json");
    writeFileSync(stub, STUB);
    const result = spawnSync(
      process.execPath,
      ["--import", pathToFileURL(stub).href, SCRIPT],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          PLAY_SERVICE_ACCOUNT_KEY: key,
          STUB_ROUTES: JSON.stringify(stubRoutes),
          STUB_LOG: log,
        },
      },
    );
    const calls = existsSync(log) ? JSON.parse(readFileSync(log, "utf8")) : [];
    return { ...result, calls };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("prints the highest bundle or APK version code and deletes the edit", () => {
  const { status, stdout, calls } = run(routes());
  assert.equal(status, 0);
  assert.equal(stdout, "52");
  assert.deepEqual(
    calls.map((call) => call.route),
    [
      `POST ${TOKEN_URI}`,
      `POST ${API}/edits`,
      `GET ${API}/edits/e1/bundles`,
      `GET ${API}/edits/e1/apks`,
      `DELETE ${API}/edits/e1`,
    ],
  );
  for (const call of calls.slice(1))
    assert.equal(call.authorization, "Bearer t1");
});

test("signs the token request with the service account key", () => {
  const { calls } = run(routes());
  const form = new URLSearchParams(calls[0].body);
  assert.equal(
    form.get("grant_type"),
    "urn:ietf:params:oauth:grant-type:jwt-bearer",
  );
  const [header, claims, signature] = form.get("assertion").split(".");
  const verifier = createVerify("RSA-SHA256");
  verifier.update(`${header}.${claims}`);
  assert.ok(verifier.verify(publicKey, signature, "base64url"));
  const decoded = JSON.parse(Buffer.from(claims, "base64url").toString("utf8"));
  assert.equal(decoded.iss, "release@example.test");
  assert.equal(decoded.aud, TOKEN_URI);
  assert.equal(
    decoded.scope,
    "https://www.googleapis.com/auth/androidpublisher",
  );
  assert.ok(decoded.exp > decoded.iat);
});

test("prints 0 when Play has no uploads", () => {
  const { status, stdout } = run(
    routes({
      [`GET ${API}/edits/e1/bundles`]: { body: {} },
      [`GET ${API}/edits/e1/apks`]: { body: {} },
    }),
  );
  assert.equal(status, 0);
  assert.equal(stdout, "0");
});

test("fails without printing a code when a read fails, and still deletes the edit", () => {
  const { status, stdout, stderr, calls } = run(
    routes({ [`GET ${API}/edits/e1/bundles`]: { status: 500 } }),
  );
  assert.notEqual(status, 0);
  assert.equal(stdout, "");
  assert.match(stderr, /Play GET \/edits\/…\/bundles failed: 500/);
  assert.equal(calls.at(-1).route, `DELETE ${API}/edits/e1`);
});

test("fails before any request when the key is not base64 JSON", () => {
  const { status, stdout, stderr, calls } = run(routes(), "not a key");
  assert.notEqual(status, 0);
  assert.equal(stdout, "");
  assert.match(
    stderr,
    /PLAY_SERVICE_ACCOUNT_KEY is not base64 service-account JSON/,
  );
  assert.deepEqual(calls, []);
});
