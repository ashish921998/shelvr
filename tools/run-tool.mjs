import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

export const runTool = (script, args, env = {}) =>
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

export function assertLocalOnly(script) {
  for (const env of [
    { CONVEX_DEPLOYMENT: "dev:example" },
    { CONVEX_DEPLOYMENT: "prod:example" },
    { CONVEX_DEPLOYMENT: "" },
    { CONVEX_DEPLOYMENT: "local:x", CONVEX_DEPLOY_KEY: "prod:example|secret" },
    {
      CONVEX_DEPLOYMENT: "anonymous:check",
      CONVEX_DEPLOY_KEY: "prod:example|secret",
    },
    {
      CONVEX_DEPLOYMENT: "anonymous:check",
      CONVEX_SELF_HOSTED_URL: "https://one.example",
    },
  ]) {
    const { status, stdout, stderr } = runTool(script, [], env);
    assert.equal(status, 1);
    assert.equal(stdout, "");
    assert.match(stderr, /only runs on a local Convex deployment/);
    assert.doesNotMatch(stderr, /secret/);
  }
}
