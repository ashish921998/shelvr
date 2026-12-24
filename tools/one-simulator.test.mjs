import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HOOK = fileURLToPath(
  new URL("../.claude/hooks/one-simulator.sh", import.meta.url),
);
const BOOTED = "0D5E1F6A-3B7C-4C21-9E84-6A1B2C3D4E5F";
const OTHER = "4DFE62F2-7FD7-4E93-8E72-98F98C1F8F0F";
const skip =
  spawnSync("sh", ["-c", "command -v jq"]).status !== 0 && "needs jq on PATH";

test("a second simulator is refused while one is booted", { skip }, (t) => {
  const bin = mkdtempSync(join(tmpdir(), "one-simulator-"));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  const refused = (
    toolInput,
    booted = `    Dev Phone (${BOOTED}) (Booted)`,
  ) => {
    writeFileSync(join(bin, "xcrun"), `#!/bin/sh\necho "${booted}"\n`, {
      mode: 0o755,
    });
    const { status } = spawnSync("bash", [HOOK], {
      input: JSON.stringify({ tool_input: toolInput }),
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    });
    return status === 2;
  };

  for (const command of [
    'U=$(xcrun simctl create "Temp" type runtime)',
    `xcrun simctl clone ${BOOTED} Temp`,
    `xcrun simctl boot ${OTHER}`,
    'xcrun simctl boot "iPhone 18 Pro" && echo up',
    "emulator -avd Pixel_10",
  ])
    assert.equal(refused({ command }), true, command);
  assert.equal(refused({ udid: OTHER }), true, "Argent, another device");

  for (const command of [
    `xcrun simctl boot ${BOOTED}`,
    `xcrun simctl shutdown ${BOOTED} && xcrun simctl boot ${OTHER}`,
    'xcrun simctl boot "Dev Phone"',
    `xcrun simctl bootstatus ${OTHER}`,
    "git status",
  ])
    assert.equal(refused({ command }), false, command);
  assert.equal(refused({ udid: BOOTED }), false, "Argent, the same device");
  assert.equal(
    refused({ macosAppPath: "/Applications/Notes.app" }),
    false,
    "Argent, no simulator",
  );
  assert.equal(
    refused({ command: `xcrun simctl boot ${OTHER}` }, ""),
    false,
    "nothing booted",
  );
});
