import { parseArgs } from "node:util";
import { isMainModule } from "./main-module.mjs";
import { chooseTarget, convexCall } from "./place-import-run.mjs";

const USAGE = `Usage:
  node tools/place-enrichment.mjs preview <venue id>
  node tools/place-enrichment.mjs apply <venue id> --confirm=<confirmation>

Reads one venue's approved official website and shows the facts it states, or writes them.
A preview writes nothing to the catalog. Both commands fetch the page, and both are off by default:
PLACE_ENRICHMENT_MODE must be "preview" or "write" on the deployment.

Commands use the deployment that apps/backend is configured for. Production needs --prod
and --confirm-production for both.

Exit codes: 0 done, 1 failed, 2 wrong usage, 3 refused or nothing to write.
`;

const EXIT = { failed: 1, usage: 2, refused: 3 };

export function readCommand(argv) {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        confirm: { type: "string" },
        prod: { type: "boolean", default: false },
        "confirm-production": { type: "boolean", default: false },
      },
    });
    const [name, placeId, ...rest] = positionals;
    if (!placeId || rest.length > 0) return null;
    if (name === "preview" && values.confirm === undefined)
      return { name, args: { placeId }, values };
    if (name === "apply" && values.confirm)
      return { name, args: { placeId, confirmation: values.confirm }, values };
    return null;
  } catch {
    return null;
  }
}

export const exitCode = ({ written, confirmation }) =>
  written !== undefined || confirmation !== undefined ? 0 : EXIT.refused;

function main(argv) {
  const request = readCommand(argv);
  if (request === null) {
    process.stderr.write(USAGE);
    return EXIT.usage;
  }
  const { name, args, values } = request;
  try {
    const target = chooseTarget({
      prod: values.prod,
      confirmed: values["confirm-production"],
      writes: true,
    });
    const result = convexCall(`placeEnrichmentPage:${name}`, args, values.prod);
    process.stdout.write(`${JSON.stringify({ target, result }, null, 2)}\n`);
    return exitCode(result);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    return EXIT.failed;
  }
}

if (isMainModule(import.meta.url))
  process.exitCode = main(process.argv.slice(2));
