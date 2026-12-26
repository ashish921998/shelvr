import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { parseArgs } from "node:util";
import { isMainModule } from "./main-module.mjs";
import { chooseTarget, convexCall } from "./place-import-run.mjs";

const USAGE = `Usage:
  node tools/place-editor.mjs [--edit] [--port=<port>]
  node tools/place-editor.mjs --prod [--edit --confirm-production] [--port=<port>]

Opens the venue editor on this computer only, for the deployment that apps/backend is
configured for. It is read-only until you pass --edit. Production needs --prod, and editing
production also needs --confirm-production. Stop it with Ctrl+C.
`;

const ADDRESS = "127.0.0.1";
const DEFAULT_PORT = 4747;
const MAX_BODY = 64 * 1024;
const TOKEN_HEADER = "x-place-editor";

const READS = new Set([
  "options",
  "cities",
  "search",
  "listed",
  "candidates",
  "venue",
  "previewVenue",
]);
const WRITES = new Set([
  "createVenue",
  "saveFacts",
  "saveReference",
  "savePlanning",
  "withdraw",
]);

const asset = (name, type) => [
  readFileSync(new URL(`./place-editor/${name}`, import.meta.url)),
  type,
];
const ASSETS = new Map([
  ["/", asset("index.html", "text/html; charset=utf-8")],
  ["/style.css", asset("style.css", "text/css; charset=utf-8")],
  ["/app.mjs", asset("app.mjs", "text/javascript; charset=utf-8")],
  ["/form.mjs", asset("form.mjs", "text/javascript; charset=utf-8")],
]);

const HEADERS = {
  "Cache-Control": "no-store",
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

export function readOptions(argv) {
  try {
    const { values } = parseArgs({
      args: argv,
      options: {
        edit: { type: "boolean", default: false },
        prod: { type: "boolean", default: false },
        "confirm-production": { type: "boolean", default: false },
        port: { type: "string", default: String(DEFAULT_PORT) },
      },
    });
    const port = Number(values.port);
    return /^\d+$/.test(values.port) && port >= 1024 && port <= 65535
      ? { ...values, port }
      : null;
  } catch {
    return null;
  }
}

function sameToken(sent, token) {
  const given = Buffer.from(typeof sent === "string" ? sent : "");
  const expected = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) return null;
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return typeof body === "object" && body !== null && !Array.isArray(body)
      ? body
      : null;
  } catch {
    return null;
  }
}

function isStill(target, current) {
  try {
    return current() === target;
  } catch {
    return false;
  }
}

export function createEditor({ call, target, token, edit, current }) {
  const answer = async (request) => {
    const host = request.headers.host ?? "";
    const { port } = request.socket.address();
    if (host !== `${ADDRESS}:${port}` && host !== `localhost:${port}`)
      return [403, { error: "host" }];
    if (request.method === "GET" && ASSETS.has(request.url))
      return [200, ...ASSETS.get(request.url)];
    const name = /^\/api\/(\w+)$/.exec(request.url ?? "")?.[1];
    if (name === undefined) return [404, { error: "not_found" }];
    if (request.method !== "POST") return [405, { error: "method" }];
    if (request.headers.origin !== `http://${host}`)
      return [403, { error: "origin" }];
    if (!sameToken(request.headers[TOKEN_HEADER], token))
      return [403, { error: "token" }];
    if (request.headers["content-type"] !== "application/json")
      return [415, { error: "content_type" }];
    const body = await readBody(request);
    if (body === null) return [400, { error: "body" }];
    if (name === "session") return [200, { target, edit }];
    if (!READS.has(name) && !WRITES.has(name))
      return [404, { error: "not_found" }];
    if (WRITES.has(name) && !edit) return [403, { error: "read_only" }];
    try {
      if (!isStill(target, current)) return [409, { error: "target" }];
      return [200, { result: await call(`placeEditor:${name}`, body) }];
    } catch {
      return [502, { error: "failed" }];
    }
  };
  return createServer(async (request, response) => {
    const [status, content, type] = await answer(request).catch(() => [
      400,
      { error: "request" },
    ]);
    response.writeHead(status, {
      ...HEADERS,
      "Content-Type": type ?? "application/json",
      ...(status === 400 ? { Connection: "close" } : {}),
    });
    response.end(type === undefined ? JSON.stringify(content) : content);
  });
}

export async function listen(server, port) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, ADDRESS, resolve);
  });
  return `http://${ADDRESS}:${server.address().port}`;
}

async function main(argv) {
  const options = readOptions(argv);
  if (options === null) {
    process.stderr.write(USAGE);
    return 2;
  }
  const { edit, prod, port } = options;
  try {
    const current = () =>
      chooseTarget({
        prod,
        confirmed: options["confirm-production"],
        writes: edit,
      });
    const target = current();
    const token = randomBytes(32).toString("base64url");
    const server = createEditor({
      call: (name, args) => convexCall(name, args, prod),
      target,
      token,
      edit,
      current,
    });
    const origin = await listen(server, port);
    process.stdout.write(
      `Venue editor for ${target}, ${edit ? "editing" : "read-only"}.\nOpen this link, and share it with nobody:\n${origin}/#${token}\n`,
    );
    return 0;
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    return 1;
  }
}

if (isMainModule(import.meta.url))
  process.exitCode = await main(process.argv.slice(2));
