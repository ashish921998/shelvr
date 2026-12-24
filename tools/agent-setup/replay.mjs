#!/usr/bin/env node
import { execFile } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const here = dirname(fileURLToPath(import.meta.url));
const { values: opt } = parseArgs({
  options: {
    env: { type: "string", default: "current,next" },
    from: { type: "string", default: join(here, "results/approvals.jsonl") },
  },
});
const asked = readFileSync(opt.from, "utf8")
  .trim()
  .split("\n")
  .map((line) => JSON.parse(line));

function stage(env) {
  const changes = join(here, "setups", env, "user-changes");
  const dir = mkdtempSync(join(tmpdir(), "replay-"));
  const guard = join(
    dir,
    "skills/gstack/hosts/claude/hooks/destructive-guard-hook",
  );
  mkdirSync(dirname(guard), { recursive: true });
  writeFileSync(guard, `#!/bin/sh\ncat >/dev/null\nprintf '%s' "$RECORDED"\n`);
  chmodSync(guard, 0o755);
  const settings = join(changes, "settings.json");
  const hooks = (
    existsSync(settings)
      ? (JSON.parse(readFileSync(settings, "utf8")).hooks?.PreToolUse ?? [])
      : []
  )
    .filter((h) => new RegExp(`^(${h.matcher})$`).test("Bash"))
    .flatMap((h) =>
      h.hooks.map((x) => x.command.replaceAll("$HOME/.claude", changes)),
    );
  return { dir, hooks };
}

const answer = (dir, hook, { why, command }) =>
  new Promise((done) => {
    const RECORDED = JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "ask",
        permissionDecisionReason: why,
      },
    });
    const child = execFile(
      "bash",
      ["-c", hook],
      { env: { ...process.env, RECORDED, CLAUDE_CONFIG_DIR: dir } },
      (_, out) =>
        done(out.trim() ? JSON.parse(out).hookSpecificOutput : undefined),
    );
    child.stdin.end(
      JSON.stringify({
        session_id: "replay",
        hook_event_name: "PreToolUse",
        tool_name: "Bash",
        tool_input: { command },
      }),
    );
  });

for (const env of opt.env.split(",")) {
  const { dir, hooks } = stage(env);
  const queue = [...asked];
  const waits = [];
  const routes = {};
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let one = queue.pop(); one; one = queue.pop()) {
        let route;
        for (const hook of hooks)
          route ??= (await answer(dir, hook, one))?.permissionDecisionReason;
        if (!route) waits.push(one);
        else
          routes[route.slice(0, 150)] = (routes[route.slice(0, 150)] ?? 0) + 1;
      }
    }),
  );
  rmSync(dir, { recursive: true, force: true });
  const hours = (list) =>
    (list.reduce((sum, x) => sum + x.seconds, 0) / 3600).toFixed(1);
  console.log(
    `${env}: ${waits.length} of ${asked.length} requests still wait for a person (${hours(waits)} of ${hours(asked)} hours)`,
  );
  for (const [route, n] of Object.entries(routes).sort((a, b) => b[1] - a[1]))
    console.log(`  ${String(n).padStart(4)}  ${route}`);
}
