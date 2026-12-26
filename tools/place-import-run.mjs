import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const BACKEND = join(ROOT, "apps/backend");
export const WHOLE_CATALOG = { pageSize: 100, maxPages: 1_000_000 };
const ATTEMPTS = 3;
const RETRY_MS = 1_000;

export function configuredEnv(directory = BACKEND, env = process.env) {
  const files = [".env", ".env.local"]
    .map((name) => join(directory, name))
    .filter((file) => existsSync(file))
    .map((file) => parseEnv(readFileSync(file, "utf8")));
  return Object.assign({}, ...files, env);
}

export const deployKeyOf = (env) =>
  env.CONVEX_DEPLOY_KEY || env.CONVEX_DEPLOYMENT_TOKEN;

export function chooseTarget(
  { prod = false, confirmed = false, writes = false },
  env = configuredEnv(),
) {
  const key = deployKeyOf(env);
  if (!key && env.CONVEX_SELF_HOSTED_URL)
    throw new Error("This tool does not work with a self-hosted deployment");
  const configured = key
    ? (/^[\w:-]+(?=\|)/.exec(key)?.[0] ?? "a deploy key")
    : env.CONVEX_DEPLOYMENT || "the default deployment";
  const elsewhere = /^(dev|preview|project|local|anonymous):/.test(configured);
  const production = prod || (key ? !elsewhere : /^prod:/.test(configured));
  if (production && !prod)
    throw new Error("This is configured for production. Pass --prod to use it");
  if (prod && key && /^(dev|preview):/.test(configured))
    throw new Error("This deploy key is not for production");
  if (production && writes && !confirmed)
    throw new Error("Writing to production needs --confirm-production");
  return production ? `production of ${configured}` : configured;
}

export function convexCall(name, args, prod = false, stderr = "inherit") {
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
      stdio: ["ignore", "pipe", stderr],
    },
  );
  return output.trim() === "" ? null : JSON.parse(output);
}

export async function attempt(action, wait = sleep) {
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
  const unfinished = () => running() || run.state === "finalizing";
  const step = async (name, args) => {
    run = await attempt(() => call(name, { runId, ...args }), wait);
  };
  while (true)
    try {
      for await (const part of dataset.batches(run.nextBatch))
        while (running() && run.nextBatch <= part.batch)
          await step("placeImports:importBatch", part);
      while (unfinished()) await step("placeImports:finish", {});
      return run;
    } catch {
      const { nextBatch: batch, nextRecord: record } = run;
      run = await call("placeImports:fail", { runId, batch, record });
      if (!running()) return run;
    }
}
