import { vi } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { runLinkJobs } from "./savePlaceLinks.test.helpers";
import type { TestBackend } from "./test.setup";

const { savePlaceBackfill } = internal;

export function controls(links: string, backfill: string, venues = "true") {
  vi.stubEnv("SAVE_PLACE_LINKS_ENABLED", links);
  vi.stubEnv("SAVE_PLACE_BACKFILL_ENABLED", backfill);
  vi.stubEnv("SAVE_PLACE_VENUES_ENABLED", venues);
}

export async function asHistory<T>(write: () => Promise<T>): Promise<T> {
  controls("false", "true");
  const result = await write();
  controls("true", "true");
  return result;
}

export async function latestRun(t: TestBackend) {
  const run = await t.run((ctx) =>
    ctx.db.query("savePlaceLinkRuns").order("desc").first(),
  );
  if (run === null) throw new Error("No backfill was started");
  return run;
}

export const measure = (
  t: TestBackend,
  ms: number,
  stages: readonly ("ready" | "linked")[] = ["ready", "linked"],
  count = 30,
) =>
  t.run(async (ctx) => {
    for (const stage of stages)
      for (let i = 0; i < count; i++)
        await ctx.db.insert("saveLatencies", {
          stage,
          ms,
          measuredAt: Date.now(),
        });
  });

export async function start(t: TestBackend) {
  vi.setSystemTime(Date.now() + 100);
  await measure(t, 1000);
  return await t.mutation(savePlaceBackfill.start, {});
}

export const resume = (t: TestBackend, batchSize?: number) =>
  t.mutation(savePlaceBackfill.resume, { batchSize });

export const step = (
  t: TestBackend,
  at: { runId: Id<"savePlaceLinkRuns">; step: number },
) => t.mutation(savePlaceBackfill.step, at);

export async function nextStep(t: TestBackend) {
  const { _id: runId, step } = await latestRun(t);
  return { runId, step };
}

export async function runBatches(t: TestBackend) {
  while ((await latestRun(t)).state === "running")
    await step(t, await nextStep(t));
  return await latestRun(t);
}

export async function settleRun(t: TestBackend, passes = 10) {
  for (let i = 0; i < passes * 10; i++) {
    const run = await runBatches(t);
    if (run.state !== "paused" || run.pause === "error") return run;
    await runLinkJobs(t);
    await resume(t);
  }
  return await latestRun(t);
}

export async function backfill(t: TestBackend) {
  await start(t);
  return await settleRun(t);
}

export const preview = (t: TestBackend, args = {}) =>
  t.action(savePlaceBackfill.preview, args);

export const verify = (t: TestBackend, args = {}) =>
  t.action(savePlaceBackfill.verify, args);

export const writes = ({ counts }: { counts: Record<string, number> }) =>
  counts.inserts + counts.updates + counts.removes;
