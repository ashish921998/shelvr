import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const BACKEND = join(ROOT, "apps/backend");
const ATTEMPTS = 3;
const RETRY_MS = 1_000;

export function configuredEnv(directory = BACKEND, env = process.env) {
  const files = [".env", ".env.local"]
    .map((name) => join(directory, name))
    .filter((file) => existsSync(file))
    .map((file) => parseEnv(readFileSync(file, "utf8")));
  return Object.assign({}, ...files, env);
}

export function chooseTarget(
  { prod = false, confirmed = false, writes = false },
  env = configuredEnv(),
) {
  const { CONVEX_DEPLOY_KEY: key, CONVEX_DEPLOYMENT: deployment } = env;
  const configured = key?.includes("|") ? key.split("|")[0] : deployment;
  const production = prod || [key, deployment].some((v) => /^prod:/.test(v));
  if (production && !prod)
    throw new Error("This is configured for production. Pass --prod to use it");
  if (production && writes && !confirmed)
    throw new Error("Writing to production needs --confirm-production");
  return production ? "production" : (configured ?? "the default deployment");
}

export function convexCall(name, args, prod = false) {
  const output = execFileSync(
    "pnpm",
    [
      "--filter",
      "backend",
      "exec",
      "convex",
      "run",
      ...(prod ? ["--prod"] : []),
      name,
      typeof args === "string" ? args : JSON.stringify(args),
    ],
    {
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  return JSON.parse(output);
}

async function attempt(action, wait) {
  for (let tries = 1; ; tries++) {
    try {
      return await action();
    } catch (error) {
      if (tries === ATTEMPTS) throw error;
      await wait(RETRY_MS * tries);
    }
  }
}

export async function drive(started, dataset, call, wait = sleep) {
  let run = started;
  const { runId } = run;
  const running = () => run.state === "running";
  const step = async (name, args) => {
    run = await attempt(() => call(name, { runId, ...args }), wait);
  };
  try {
    for await (const part of dataset.batches(run.nextBatch))
      while (running() && run.nextBatch <= part.batch)
        await step("placeImports:importBatch", part);
    while (running()) await step("placeImports:finish", {});
  } catch {
    const { nextBatch: batch } = run;
    return await call("placeImports:fail", { runId, batch });
  }
  return run;
}
