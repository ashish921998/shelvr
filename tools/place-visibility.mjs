import { parseArgs } from "node:util";
import { isMainModule } from "./main-module.mjs";
import {
  attempt,
  chooseTarget,
  convexCall,
  WHOLE_CATALOG,
} from "./place-import-run.mjs";

const USAGE = `Usage:
  node tools/place-visibility.mjs preview hide venues <venue id>...
  node tools/place-visibility.mjs preview hide run <import run id>
  node tools/place-visibility.mjs preview restore <operation id> [venue id]...
  node tools/place-visibility.mjs hide venues <venue id>... --confirm=<confirmation> --reason=<why>
  node tools/place-visibility.mjs hide run <import run id> --confirm=<confirmation> --reason=<why>
  node tools/place-visibility.mjs restore <operation id> [venue id]... --confirm=<confirmation> --reason=<why>
  node tools/place-visibility.mjs status [operation id]
  node tools/place-visibility.mjs run <import run id>
  node tools/place-visibility.mjs restores <operation id>
  node tools/place-visibility.mjs results <operation id> [--outcome=<outcome>] [--cursor=<cursor>]
  node tools/place-visibility.mjs venue <venue id>
  node tools/place-visibility.mjs resume <operation id>
  node tools/place-visibility.mjs cancel <operation id>
  node tools/place-visibility.mjs audit

Commands use the deployment that apps/backend is configured for. Production needs --prod,
and hide, restore, resume and cancel on production also need --confirm-production.

Exit codes: 0 done, 1 failed or nothing to do, 2 wrong usage, 3 stale, cancelled or still open.
`;

const EXIT = { failed: 1, usage: 2, stopped: 3 };
const RESULTS_PAGE = 100;

const isOpen = ({ state }) => state === "checking" || state === "running";

export function readTarget([action, ...rest]) {
  if (action === "hide") {
    const [kind, ...ids] = rest;
    if (kind === "venues" && ids.length > 0) return { action, placeIds: ids };
    if (kind === "run" && ids.length === 1) return { action, runId: ids[0] };
  }
  if (action === "restore" && rest.length > 0) {
    const [restores, ...placeIds] = rest;
    return { action, restores, ...(placeIds.length > 0 ? { placeIds } : {}) };
  }
  return null;
}

export async function preview(target, { call }) {
  let report = await call("placeVisibility:preview", target);
  const listed = [...report.protected];
  while (report.next !== undefined) {
    report = await call("placeVisibility:preview", {
      ...target,
      from: report.next,
    });
    listed.push(...report.protected);
  }
  return { ...report, protected: listed.slice(0, RESULTS_PAGE) };
}

export async function resume(operationId, { call, wait }) {
  let progress;
  do
    progress = await attempt(
      () => call("placeVisibility:drive", { operationId }),
      wait,
    );
  while (isOpen(progress));
  return progress;
}

export async function execute(target, { confirm, reason }, options) {
  const { call, wait } = options;
  const { operationId } = await attempt(
    () =>
      call("placeVisibility:start", {
        ...target,
        confirmation: confirm,
        reason,
      }),
    wait,
  );
  return await resume(operationId, options);
}

const operationExit = ({ state }) => (state === "completed" ? 0 : EXIT.stopped);

const change = (action) => ({
  writes: true,
  confirmed: true,
  read: (args) => readTarget([action, ...args]),
  run: (target, options) => execute(target, options, options),
  exit: operationExit,
});

const one = (key) => (args) => (args.length === 1 ? { [key]: args[0] } : null);

const COMMANDS = {
  preview: {
    read: readTarget,
    run: preview,
    exit: ({ confirmation }) => (confirmation === undefined ? EXIT.failed : 0),
  },
  hide: change("hide"),
  restore: change("restore"),
  status: {
    read: (args) => (args.length === 0 ? {} : one("operationId")(args)),
    run: (input, { call }) => call("placeVisibility:status", input),
  },
  run: {
    read: one("runId"),
    run: (input, { call }) => call("placeVisibility:status", input),
  },
  restores: {
    read: one("restores"),
    run: (input, { call }) => call("placeVisibility:status", input),
  },
  results: {
    read: one("operationId"),
    run: (input, { call, outcome, cursor }) =>
      call("placeVisibility:results", {
        ...input,
        ...(outcome === undefined ? {} : { outcome }),
        cursor: cursor ?? null,
        pageSize: RESULTS_PAGE,
      }),
  },
  venue: {
    read: one("placeId"),
    run: (input, { call }) => call("placeVisibility:venue", input),
  },
  resume: {
    writes: true,
    read: one("operationId"),
    run: ({ operationId }, options) => resume(operationId, options),
    exit: operationExit,
  },
  cancel: {
    writes: true,
    read: one("operationId"),
    run: (input, { call }) => call("placeVisibility:cancel", input),
  },
  audit: {
    read: (args) => (args.length === 0 ? {} : null),
    run: async (_, { call }) => ({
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
        outcome: { type: "string" },
        cursor: { type: "string" },
        prod: { type: "boolean", default: false },
        "confirm-production": { type: "boolean", default: false },
      },
    });
    const [name, ...args] = positionals;
    if (!Object.hasOwn(COMMANDS, name ?? "")) return null;
    const command = COMMANDS[name];
    const input = command.read(args);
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
