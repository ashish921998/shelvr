import { parseArgs } from "node:util";
import { isMainModule } from "./main-module.mjs";
import {
  attempt,
  chooseTarget,
  convexCall,
  WHOLE_CATALOG,
} from "./place-import-run.mjs";

const USAGE = `Usage:
  node tools/place-identity.mjs reviews [--reason=<reason>] [--cursor=<cursor>]
  node tools/place-identity.mjs review <review id>
  node tools/place-identity.mjs namesakes <review id> [--cursor=<cursor>]
  node tools/place-identity.mjs find <part of a name>
  node tools/place-identity.mjs preview existing <review id> <venue id> [--id=keep|replace]
  node tools/place-identity.mjs preview new <review id>
  node tools/place-identity.mjs preview merge <venue id> into <venue id> [--keep=<provider>:<id>]...
  node tools/place-identity.mjs settle existing <review id> <venue id> [--id=keep|replace] --confirm=<confirmation> --reason=<why>
  node tools/place-identity.mjs settle new <review id> --confirm=<confirmation> --reason=<why>
  node tools/place-identity.mjs merge <venue id> into <venue id> [--keep=<provider>:<id>]... --confirm=<confirmation> --reason=<why>
  node tools/place-identity.mjs status [merge id]
  node tools/place-identity.mjs venue <venue id>
  node tools/place-identity.mjs resume <merge id>
  node tools/place-identity.mjs audit

In a merge the first venue goes away and the second one stays. A merge cannot be undone.

Commands use the deployment that apps/backend is configured for. Production needs --prod,
and settle, merge and resume on production also need --confirm-production.

For reviews, --reason is the review's reason. For settle and merge, it is why you decided so.
Exit codes: 0 done, 1 failed or refused, 2 wrong usage, 3 merge not finished.
`;

const EXIT = { failed: 1, usage: 2, stopped: 3 };
const PAGE = 100;
const REVIEWS = "placeIdentityReviews";

const isOpen = ({ state }) => state !== "completed";

function readKeep(values = []) {
  const keep = values.map((value) => {
    const [provider, ...ref] = value.split(":");
    return { provider, ref: ref.join(":") };
  });
  return keep.every(({ provider, ref }) => provider && ref) ? keep : null;
}

export function readPair([loserId, into, survivorId, ...rest], values) {
  const keep = readKeep(values.keep);
  const wrong =
    into !== "into" ||
    !survivorId ||
    rest.length > 0 ||
    keep === null ||
    values.id !== undefined;
  return wrong
    ? null
    : { loserId, survivorId, ...(keep.length > 0 ? { keep } : {}) };
}

export function readSettlement([choice, reviewId, placeId, ...rest], values) {
  if (!reviewId || rest.length > 0 || values.keep !== undefined) return null;
  const { id } = values;
  if (choice === "new")
    return placeId === undefined && id === undefined
      ? { reviewId, choice }
      : null;
  if (choice !== "existing" || !placeId) return null;
  if (id !== undefined && id !== "keep" && id !== "replace") return null;
  return { reviewId, choice, placeId, ...(id === undefined ? {} : { id }) };
}

export async function resume(mergeId, { call, wait }) {
  let progress;
  do
    progress = await attempt(
      () => call("placeMerges:drive", { mergeId }),
      wait,
    );
  while (isOpen(progress));
  return progress;
}

const confirmedCall = (name, input, { confirm, reason, call, wait }) =>
  attempt(() => call(name, { ...input, confirmation: confirm, reason }), wait);

export const settle = (settlement, options) =>
  confirmedCall(`${REVIEWS}:settle`, settlement, options);

export async function merge(pair, options) {
  const { mergeId } = await confirmedCall("placeMerges:start", pair, options);
  return await resume(mergeId, options);
}

const one = (key) => (args) => (args.length === 1 ? { [key]: args[0] } : null);
const mergeExit = (progress) => (isOpen(progress) ? EXIT.stopped : 0);

const COMMANDS = {
  reviews: {
    read: (args) => (args.length === 0 ? {} : null),
    run: (_, { call, reason, cursor }) =>
      call(`${REVIEWS}:list`, {
        cursor: cursor ?? null,
        pageSize: PAGE,
        ...(reason === undefined ? {} : { reason }),
      }),
  },
  review: {
    read: one("reviewId"),
    run: (input, { call }) => call(`${REVIEWS}:inspect`, input),
  },
  namesakes: {
    read: one("reviewId"),
    run: (input, { call, cursor }) =>
      call(`${REVIEWS}:namesakes`, {
        ...input,
        cursor: cursor ?? null,
        pageSize: PAGE,
      }),
  },
  find: {
    read: (args) => (args.length > 0 ? { text: args.join(" ") } : null),
    run: (input, { call }) => call(`${REVIEWS}:findVenues`, input),
  },
  preview: {
    read: ([what, ...args], values) =>
      what === "merge"
        ? readPair(args, values)
        : readSettlement([what, ...args], values),
    run: (input, { call }) =>
      call(
        input.reviewId === undefined
          ? "placeMerges:preview"
          : `${REVIEWS}:preview`,
        input,
      ),
    exit: ({ confirmation }) => (confirmation === undefined ? EXIT.failed : 0),
  },
  settle: {
    writes: true,
    confirmed: true,
    read: readSettlement,
    run: (input, options) => settle(input, options),
  },
  merge: {
    writes: true,
    confirmed: true,
    read: readPair,
    run: (input, options) => merge(input, options),
    exit: mergeExit,
  },
  status: {
    read: (args) => (args.length === 0 ? {} : one("mergeId")(args)),
    run: (input, { call }) => call("placeMerges:status", input),
  },
  venue: {
    read: one("placeId"),
    run: async (input, { call }) => ({
      merges: await call("placeMerges:status", input),
      decisions: await call(`${REVIEWS}:decisions`, input),
    }),
  },
  resume: {
    writes: true,
    read: one("mergeId"),
    run: ({ mergeId }, options) => resume(mergeId, options),
    exit: mergeExit,
  },
  audit: {
    read: (args) => (args.length === 0 ? {} : null),
    run: async (_, { call }) => ({
      identity: await call("placeMerges:audit", WHOLE_CATALOG),
      visibility: await call("placeVisibility:audit", WHOLE_CATALOG),
      imports: await call("placeImports:audit", WHOLE_CATALOG),
      references: await call("placeRefs:audit", WHOLE_CATALOG),
    }),
    exit: (reports) =>
      Object.values(reports).every(({ readiness }) => readiness.ready)
        ? 0
        : EXIT.failed,
  },
};

export function readCommand(argv) {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        confirm: { type: "string" },
        reason: { type: "string" },
        cursor: { type: "string" },
        id: { type: "string" },
        keep: { type: "string", multiple: true },
        prod: { type: "boolean", default: false },
        "confirm-production": { type: "boolean", default: false },
      },
    });
    const [name, ...args] = positionals;
    if (!Object.hasOwn(COMMANDS, name ?? "")) return null;
    const command = COMMANDS[name];
    const input = command.read(args, values);
    const unconfirmed =
      command.confirmed && !(values.confirm && values.reason?.trim());
    return input === null || unconfirmed ? null : { command, input, values };
  } catch {
    return null;
  }
}

async function main(argv) {
  const request = readCommand(argv);
  if (request === null) {
    process.stderr.write(USAGE);
    return EXIT.usage;
  }
  const { command, input, values } = request;
  try {
    const target = chooseTarget({
      prod: values.prod,
      confirmed: values["confirm-production"],
      writes: command.writes === true,
    });
    const call = (name, args) => convexCall(name, args, values.prod);
    const result = await command.run(input, { ...values, call });
    process.stdout.write(`${JSON.stringify({ target, result }, null, 2)}\n`);
    return command.exit?.(result) ?? 0;
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    return EXIT.failed;
  }
}

if (isMainModule(import.meta.url))
  process.exitCode = await main(process.argv.slice(2));
