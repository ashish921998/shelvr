import * as fc from "fast-check";

Object.assign(globalThis, { Convex: {} });

fc.configureGlobal({
  seed: Number(process.env.FC_SEED ?? 20261005),
  numRuns: Number(process.env.FC_RUNS ?? 200),
});
