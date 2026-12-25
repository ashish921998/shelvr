import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HOOK = fileURLToPath(
  new URL("../.claude/hooks/one-simulator.mjs", import.meta.url),
);
const BOOTED = "0D5E1F6A-3B7C-4C21-9E84-6A1B2C3D4E5F";
const OTHER = "4DFE62F2-7FD7-4E93-8E72-98F98C1F8F0F";

test("a second simulator is refused while one is booted", (t) => {
  const bin = mkdtempSync(join(tmpdir(), "one-simulator-"));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  const refused = (
    toolInput,
    booted = `    Dev Phone (${BOOTED}) (Booted)`,
    tool = "Bash",
  ) => {
    writeFileSync(join(bin, "xcrun"), `#!/bin/sh\necho "${booted}"\n`, {
      mode: 0o755,
    });
    const { status } = spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify({ tool_name: tool, tool_input: toolInput }),
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    });
    assert.ok(status === 0 || status === 2, `exit ${status}`);
    return status === 2;
  };

  for (const command of [
    'U=$(xcrun simctl create "Temp" type runtime)',
    `xcrun simctl clone ${BOOTED} Temp`,
    `xcrun simctl boot ${OTHER}`,
    `time -p xcrun simctl boot ${OTHER}`,
    'xcrun simctl boot "iPhone 18 Pro" && echo up',
    "emulator -avd Pixel_10",
    'xcrun simctl boot "$simulator_udid"',
    "xcrun simctl boot $UDID",
    `test -f x && xcrun simctl shutdown ${BOOTED}; xcrun simctl boot ${OTHER}`,
    `true && xcrun simctl shutdown ${BOOTED} && xcrun simctl boot ${OTHER}; xcrun simctl boot ${BOOTED}`,
    `if test -f x; then xcrun simctl shutdown ${BOOTED}; fi\nxcrun simctl boot ${OTHER}`,
    `if test -f x; then\n  xcrun simctl shutdown ${BOOTED}\nfi\nxcrun simctl boot ${OTHER}`,
    `if test -f x; then\n  true\nelse\n  xcrun simctl shutdown ${BOOTED}\nfi\nxcrun simctl boot ${OTHER}`,
    `for f in *.x; do\n  xcrun simctl shutdown ${BOOTED}\ndone\nxcrun simctl boot ${OTHER}`,
    `cat <<'EOF'\nxcrun simctl shutdown ${BOOTED}\nEOF\nxcrun simctl boot ${OTHER}`,
    `bash <<'EOF'\nxcrun simctl boot ${OTHER}\nEOF`,
    `cat <<EOF\n$(xcrun simctl boot ${OTHER})\nEOF`,
    `if test -f x; then\n  if test -f y; then\n    xcrun simctl shutdown ${BOOTED}\n  fi\n  xcrun simctl boot ${OTHER}\nfi`,
    `if test -f x; then\n  xcrun simctl shutdown ${BOOTED}\nelse\n  xcrun simctl boot ${OTHER}\nfi`,
    `xcrun --sdk iphonesimulator simctl boot ${OTHER}`,
    `${`if false; then xcrun simctl shutdown ${OTHER}; fi\n`.repeat(30)}xcrun simctl boot ${OTHER}`,
    `false && { echo skipped; xcrun simctl shutdown ${BOOTED}; }; xcrun simctl boot ${OTHER}`,
    `false && (echo skipped; xcrun simctl shutdown ${BOOTED}); xcrun simctl boot ${OTHER}`,
    `case x in\n  y) xcrun simctl shutdown ${BOOTED} ;;\nesac\nxcrun simctl boot ${OTHER}`,
    `if test -f x; then\n  echo $(date)\n  xcrun simctl shutdown ${BOOTED}\nfi\nxcrun simctl boot ${OTHER}`,
    `xcrun simctl boot ${OTHER}; echo "$(xcrun simctl shutdown ${BOOTED})"`,
    `false && echo "$(xcrun simctl shutdown ${BOOTED})"; xcrun simctl boot ${OTHER}`,
    `if test -f x; then echo "$(xcrun simctl shutdown ${BOOTED})"; fi; xcrun simctl boot ${OTHER}`,
    `cat <<A; cat <<'B'\n$(xcrun simctl boot ${OTHER})\nA\nx\nB`,
    `cat <<EOF\n$(printf ')'; xcrun simctl boot ${OTHER})\nEOF`,
    `cat <<'A'; bash <<'B'\nxcrun simctl shutdown ${BOOTED}\nA\nxcrun simctl boot ${OTHER}\nB`,
    `echo "$(date) and $(xcrun simctl boot ${OTHER})"`,
    `echo "\`xcrun simctl boot ${OTHER}\`"`,
    `echo '"$(xcrun simctl shutdown ${BOOTED})"'; xcrun simctl boot ${OTHER}`,
    `echo "it's $(xcrun simctl boot ${OTHER})"`,
    `if test -f x; then xcrun simctl shutdown ${BOOTED}; fi && xcrun simctl boot ${OTHER}`,
    `true || (xcrun simctl shutdown ${BOOTED}) && xcrun simctl boot ${OTHER}`,
    `false && (xcrun simctl shutdown ${BOOTED}); xcrun simctl boot ${OTHER}`,
    `false && xcrun simctl shutdown ${BOOTED} && { echo a; echo b; }; xcrun simctl boot ${OTHER}`,
    `false && { xcrun simctl shutdown ${BOOTED}; }; xcrun simctl boot ${OTHER}`,
    `xcrun simctl bootstatus ${OTHER} -b`,
    `xcrun simctl bootstatus -b ${OTHER}`,
    `sh -c 'xcrun simctl boot ${OTHER}'`,
    `sh -ce 'xcrun simctl boot ${OTHER}'`,
    `sh -c -e 'xcrun simctl boot ${OTHER}'`,
    `bash -euo pipefail -c 'xcrun simctl boot ${OTHER}'`,
    `bash -nc 'xcrun simctl shutdown ${BOOTED}'; xcrun simctl boot ${OTHER}`,
    `bash wrapper.sh -c 'xcrun simctl shutdown ${BOOTED}'; xcrun simctl boot ${OTHER}`,
    `bash -lc "cd apps/ios && xcrun simctl boot \\"${OTHER}\\""`,
    `false && sh -c 'xcrun simctl shutdown ${BOOTED}'; xcrun simctl boot ${OTHER}`,
    "xcrun simctl boot 'iPhone 17'",
    'xcrun simctl boot "Dev Phone Pro"',
    `xcrun simctl boot ${BOOTED}; xcrun simctl boot ${OTHER}`,
    `xcrun simctl boot \\\n  ${OTHER}`,
    'U="$(xcrun simctl create Temp type runtime)"',
    `if true; then /usr/bin/xcrun simctl boot ${OTHER}; fi`,
  ])
    assert.equal(refused({ command }), true, command);
  assert.equal(refused({ udid: OTHER }), true, "Argent, another device");

  for (const command of [
    `xcrun simctl boot ${BOOTED}`,
    `xcrun simctl shutdown ${BOOTED} && xcrun simctl boot ${OTHER}`,
    'xcrun simctl boot "Dev Phone"',
    `xcrun simctl bootstatus ${OTHER}`,
    `xcrun simctl boot ${BOOTED.toLowerCase()} 2>/dev/null || true`,
    'rg "simctl create" docs',
    `cd apps/ios && xcrun simctl shutdown ${BOOTED} && (xcrun simctl boot ${OTHER})`,
    `xcrun simctl bootstatus ${BOOTED} -b`,
    "xcrun simctl bootstatus booted -b",
    `xcrun simctl shutdown ${BOOTED} && xcrun simctl bootstatus ${OTHER} -b`,
    `bash -c 'xcrun simctl shutdown ${BOOTED} && xcrun simctl boot ${OTHER}'`,
    `bash scripts/check.sh 'xcrun simctl boot ${OTHER}'`,
    `cd apps/ios && xcrun simctl shutdown ${BOOTED} && { sleep 1; xcrun simctl boot ${OTHER}; }`,
    `cd apps/ios && (xcrun simctl shutdown ${BOOTED}) && xcrun simctl boot ${OTHER}`,
    `cd apps/ios && { xcrun simctl shutdown ${BOOTED}; } && xcrun simctl boot ${OTHER}`,
    `cd apps/ios && echo "$(xcrun simctl shutdown ${BOOTED})" && xcrun simctl boot ${OTHER}`,
    `rg '"$(xcrun simctl boot ${OTHER})"' docs`,
    `cat <<EOF\n$(date)\nxcrun simctl boot ${OTHER}\nEOF`,
    `echo "$(date)\nxcrun simctl boot ${OTHER}"`,
    `echo "$(xcrun simctl shutdown ${BOOTED})"; xcrun simctl boot ${OTHER}`,
    `OUT="$(xcrun simctl shutdown ${BOOTED})" && xcrun simctl boot ${OTHER}`,
    `{ echo now; xcrun simctl shutdown ${BOOTED}; }; xcrun simctl boot ${OTHER}`,
    `(cd apps/ios; xcrun simctl shutdown ${BOOTED}); xcrun simctl boot ${OTHER}`,
    `xcrun simctl shutdown ${BOOTED} || { echo failed; exit 1; }; xcrun simctl boot ${OTHER}`,
    "xcrun --sdk iphonesimulator --show-sdk-path",
    `if test -f x; then\n  xcrun simctl shutdown ${BOOTED} || exit 1\n  xcrun simctl boot ${OTHER}\nfi`,
    `cat > notes.sh <<'EOF'\nxcrun simctl boot ${OTHER}\nEOF`,
    `git commit -m "$(cat <<'EOF'\nfix: a hook\n\nxcrun simctl boot ${OTHER}\nEOF\n)"`,
    `cat <<-EOF\n\txcrun simctl boot ${OTHER}\n\tEOF\necho done`,
    `if test -f x; then\n  true\nfi\nxcrun simctl shutdown ${BOOTED}\nxcrun simctl boot ${OTHER}`,
    `cd apps/ios && xcrun simctl shutdown ${BOOTED} &&\n  xcrun simctl boot ${OTHER}`,
    `test -f x && xcrun simctl shutdown ${OTHER}; xcrun simctl boot ${BOOTED}`,
    `echo hi # later; xcrun simctl boot ${OTHER}`,
    `cd apps/ios && xcrun simctl shutdown ${BOOTED} && sleep 1 && xcrun simctl boot ${OTHER}`,
    `xcrun simctl shutdown ${BOOTED}; sleep 1; xcrun simctl boot ${OTHER}`,
    'git commit -m "Hook: refuse simctl clone"',
    "git status",
  ])
    assert.equal(refused({ command }), false, command);
  assert.equal(refused({ udid: BOOTED }), false, "Argent, the same device");
  assert.equal(
    refused({ macosAppPath: "/Applications/Notes.app" }),
    false,
    "Argent, no simulator",
  );
  for (const udid of [
    "macos-app-com.apple.Notes",
    "argent-cloud:android:pixel",
  ])
    assert.equal(refused({ udid }), false, udid);

  const simulator = "mcp__Claude_Code_iOS_Simulator__control";
  for (const [input, expected] of [
    [{ action: "attach", device: OTHER }, true],
    [{ action: "attach", device: "Dev Phone" }, false],
    [{ action: "attach" }, false],
    [{ action: "screenshot", device: OTHER }, false],
  ])
    assert.equal(refused(input, undefined, simulator), expected, input.action);

  assert.equal(
    refused({ command: `xcrun simctl boot ${OTHER}` }, ""),
    false,
    "nothing booted",
  );
  assert.equal(
    refused(
      { command: `xcrun simctl boot ${OTHER} && xcrun simctl boot ${BOOTED}` },
      "",
    ),
    true,
    "two at once",
  );
});
