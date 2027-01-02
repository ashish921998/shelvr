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

test("agents use only an already booted iOS simulator and leave it running", (t) => {
  const bin = mkdtempSync(join(tmpdir(), "one-simulator-"));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  const refused = (
    toolInput,
    booted = `    Dev Phone (${BOOTED}) (Booted)`,
    tool = "Bash",
    listStatus = 0,
    listError = "",
  ) => {
    writeFileSync(
      join(bin, "xcrun"),
      `#!/bin/sh
if [ ${listStatus} -ne 0 ]; then
  echo '${listError}' >&2
  exit ${listStatus}
fi
if [ "$2" = "--set" ]; then
  if [ "$3" = "/tmp/Other Set" ]; then echo "Other Phone (${OTHER}) (Booted)"; fi
  exit 0
fi
echo "${booted}"
`,
      {
        mode: 0o755,
      },
    );
    const { status } = spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify({ tool_name: tool, tool_input: toolInput }),
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    });
    assert.ok(status === 0 || status === 2, `exit ${status}`);
    return status === 2;
  };

  for (const state of ["", "Shutdown", "Booting"]) {
    const listing = state && `    Dev Phone (${OTHER}) (${state})`;
    for (const [tool, input] of [
      ["Bash", { command: `xcrun simctl boot ${OTHER}` }],
      ["Bash", { command: `xcrun simctl bootstatus ${OTHER} -b` }],
      ["Bash", { command: `argent run boot-device --udid ${OTHER}` }],
      ["mcp__argent__boot-device", { udid: OTHER }],
      [
        "mcp__Claude_Code_iOS_Simulator__control",
        { action: "launch", device: OTHER },
      ],
    ])
      assert.equal(
        refused(input, listing, tool),
        true,
        `${tool} on ${state || "idle Mac"}`,
      );
  }

  for (const command of [
    `xcrun simctl boot ${BOOTED}`,
    'xcrun simctl boot "Dev Phone"',
    `xcrun simctl boot ${BOOTED.toLowerCase()} 2>/dev/null || true`,
    `xcrun simctl bootstatus ${BOOTED} -b`,
    `xcrun simctl --set "/tmp/Other Set" bootstatus ${OTHER} -b`,
    "xcrun simctl bootstatus booted -b",
    `argent run boot-device --udid ${BOOTED} --force=false`,
    `argent run boot-device --udid ${BOOTED} --force false`,
    `argent run boot-device --udid ${BOOTED} --force=0`,
    'U=$(xcrun simctl create "Temp" type runtime)',
    `xcrun simctl clone ${BOOTED} Temp`,
    `xcrun simctl boot ${OTHER}`,
    `time -p xcrun simctl boot ${OTHER}`,
    'xcrun simctl boot "iPhone 18 Pro" && echo up',
    "emulator -avd Pixel_10",
    'xcrun simctl boot "$simulator_udid"',
    "xcrun simctl boot $UDID",
    `bash <<'EOF'\nxcrun simctl boot ${OTHER}\nEOF`,
    `echo -n x | bash <<'EOF'\nxcrun simctl boot ${OTHER}\nEOF`,
    `cat <<EOF\n$(xcrun simctl boot ${OTHER})\nEOF`,
    `xcrun --sdk iphonesimulator simctl boot ${OTHER}`,
    `bash -n <<EOF\n$(xcrun simctl boot ${OTHER})\nEOF`,
    `cat <<A; cat <<'B'\n$(xcrun simctl boot ${OTHER})\nA\nx\nB`,
    `cat <<EOF\n$(printf ')'; xcrun simctl boot ${OTHER})\nEOF`,
    `echo "$(date) and $(xcrun simctl boot ${OTHER})"`,
    `echo "\`xcrun simctl boot ${OTHER}\`"`,
    `echo "it's $(xcrun simctl boot ${OTHER})"`,
    `xcrun simctl bootstatus ${OTHER} -b`,
    `xcrun simctl bootstatus -b ${OTHER}`,
    `sh -c 'xcrun simctl boot ${OTHER}'`,
    `sh -ce 'xcrun simctl boot ${OTHER}'`,
    `sh -c -e 'xcrun simctl boot ${OTHER}'`,
    `bash -euo pipefail -c 'xcrun simctl boot ${OTHER}'`,
    `bash -lc "cd apps/ios && xcrun simctl boot \\"${OTHER}\\""`,
    "xcrun simctl boot 'iPhone 17'",
    'xcrun simctl boot "Dev Phone Pro"',
    `xcrun simctl boot ${BOOTED}; xcrun simctl boot ${OTHER}`,
    `xcrun simctl boot \\\n  ${OTHER}`,
    'U="$(xcrun simctl create Temp type runtime)"',
    `if true; then /usr/bin/xcrun simctl boot ${OTHER}; fi`,
    `xcrun simctl shutdown ${BOOTED} && xcrun simctl boot ${OTHER}`,
    `xcrun simctl shutdown ${BOOTED} || xcrun simctl boot ${OTHER}`,
    `xcrun simctl shutdown ${BOOTED} & xcrun simctl boot ${OTHER}`,
    `xcrun simctl shutdown ${BOOTED}\nxcrun simctl boot ${OTHER}`,
    `xcrun simctl shutdown ${BOOTED}`,
    `xcrun simctl 'shutdown' ${BOOTED}`,
    `xcrun simctl "bootstatus" ${OTHER} '-b'`,
    `xcrun simctl --set "/tmp/Device Set" boot ${OTHER}`,
    'xcrun simctl --set "/tmp/Device Set" boot "Dev Phone"',
    `xcrun simctl bootstatus ${BOOTED} -b && xcrun simctl --set "/tmp/Other Set" bootstatus ${BOOTED} -b`,
    `ARGENT_UDID=${OTHER} argent run boot-device`,
    `argent run shutdown-device --args '{"udid":"${BOOTED}"}'`,
    "argent run boot-device --args -",
    `argent run shutdown-device --udid ${BOOTED}`,
    `argent run boot-device --udid=${BOOTED} --force`,
    `argent run boot-device --udid ${BOOTED} --force=true`,
    `argent run boot-device --udid ${BOOTED} --force 1`,
    `argent run boot-device --udid ${BOOTED} --force=$FORCE`,
    `test -f x && xcrun simctl shutdown ${OTHER}; xcrun simctl boot ${BOOTED}`,
    `if test -f x; then\n  true\nelse\n  xcrun simctl boot ${OTHER}\nfi`,
    `case x in\n  y) xcrun simctl boot ${OTHER} ;;\nesac`,
    `false && { echo a; (xcrun simctl boot ${OTHER}); }`,
  ])
    assert.equal(refused({ command }), true, command);
  assert.equal(refused({ udid: OTHER }), true, "Argent, another device");

  for (const command of [
    `xcrun simctl bootstatus ${OTHER}`,
    'rg "simctl create" docs',
    `bash scripts/check.sh 'xcrun simctl boot ${OTHER}'`,
    `rg '"$(xcrun simctl boot ${OTHER})"' docs`,
    `cat <<EOF\n$(date)\nxcrun simctl boot ${OTHER}\nEOF`,
    `echo "$(date)\nxcrun simctl boot ${OTHER}"`,
    "xcrun --sdk iphonesimulator --show-sdk-path",
    `cat > notes.sh <<'EOF'\nxcrun simctl boot ${OTHER}\nEOF`,
    `git commit -m "$(cat <<'EOF'\nfix: a hook\n\nxcrun simctl boot ${OTHER}\nEOF\n)"`,
    `cat <<-EOF\n\txcrun simctl boot ${OTHER}\n\tEOF\necho done`,
    `echo hi # later; xcrun simctl boot ${OTHER}`,
    'git commit -m "Hook: refuse simctl clone"',
    "git status",
    "argent run boot-device --help",
    'argent run boot-device --macosAppPath "/Applications/Notes.app"',
    "argent run boot-device --electronAppPath=/Applications/App.app",
    `bash -n <<'EOF'\nxcrun simctl boot ${OTHER}\nEOF`,
    `bash -nc 'xcrun simctl boot ${OTHER}'`,
  ])
    assert.equal(refused({ command }), false, command);
  assert.equal(
    refused({ udid: BOOTED }, undefined, "mcp__argent__boot-device"),
    true,
    "no explicit boot even for a running device",
  );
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
    [{ action: "attach" }, true],
    [{ action: "launch", udid: BOOTED.toLowerCase() }, false],
    [{ action: "launch" }, true],
    [{ action: "screenshot", device: OTHER }, false],
  ])
    assert.equal(refused(input, undefined, simulator), expected, input.action);

  for (const [command, expected] of [
    [`xcrun simctl boot ${OTHER} && xcrun simctl bootstatus ${OTHER} -b`, true],
    ['xcrun simctl boot "$UDID"; xcrun simctl bootstatus "$UDID" -b', true],
    ['xcrun simctl boot "$UDID"; xcrun simctl boot "$udid"', true],
    [
      `xcrun simctl boot ${OTHER}; xcrun simctl bootstatus ${OTHER.toLowerCase()} -b`,
      true,
    ],
    [`for id in ${BOOTED} ${OTHER}; do xcrun simctl boot "$id"; done`, true],
    ['for avd in Pixel_10 Pixel_11; do emulator -avd "$avd" & done', true],
    [
      'for avd in Pixel_10 Pixel_11; do argent run boot-device --avdName "$avd"; done',
      true,
    ],
    [
      `UDID=${BOOTED}; xcrun simctl boot "$UDID"; UDID=${OTHER}; xcrun simctl boot "$UDID"`,
      true,
    ],
    ["emulator -avd Pixel_10 & emulator -avd Pixel_11", true],
    [
      `xcrun simctl --set "/tmp/A" boot ${OTHER} && xcrun simctl --set "/tmp/A" bootstatus ${OTHER} -b`,
      true,
    ],
    [
      `xcrun simctl --set "/tmp/A" boot ${OTHER}; xcrun simctl --set "/tmp/B" boot ${OTHER}`,
      true,
    ],
    [`xcrun simctl --set "/tmp/Other Set" boot ${BOOTED}`, true],
    [`cd /tmp && xcrun simctl --set relative boot ${OTHER}`, true],
    [`xcrun simctl --set=relative boot ${OTHER}`, true],
    [`xcrun simctl --set ~/Devices bootstatus ${OTHER} -b`, true],
    ["xcrun simctl --set relative list devices", false],
    [`xcrun simctl boot ${OTHER}; emulator -avd Pixel_10`, true],
    [`emulator -avd Pixel_10 & xcrun simctl boot ${OTHER}`, true],
    [
      `xcrun simctl boot ${BOOTED}; xcrun simctl --set "/tmp/Other Set" bootstatus ${OTHER} -b`,
      true,
    ],
    [`xcrun simctl boot ${OTHER}; xcrun simctl shutdown ${OTHER}`, true],
    [`xcrun simctl shutdown ${OTHER}`, true],
    ["xcrun simctl shutdown all", true],
    [`xcrun simctl clone ${OTHER} Temp`, true],
    ["xcrun simctl boot", true],
    [`argent run boot-device --udid ${OTHER} --force`, true],
  ])
    assert.equal(refused({ command }, ""), expected, command);
  assert.equal(
    refused(
      { udid: BOOTED, force: true },
      undefined,
      "mcp__argent__boot-device",
    ),
    true,
  );
  assert.equal(
    refused({ command: "argent run boot-device --udid emulator-5554" }, ""),
    false,
  );
  assert.equal(
    refused({ udid: BOOTED }, undefined, "mcp__argent__shutdown-device"),
    true,
  );
  assert.equal(
    refused({ command: "xcrun simctl create Temp type runtime" }, ""),
    true,
  );
  assert.equal(refused({ command: "emulator -avd Pixel_10" }, ""), false);
  assert.equal(
    refused(
      { command: "emulator -avd Pixel_10" },
      `    Dev Phone (${BOOTED}) (Booting)`,
    ),
    true,
  );
  assert.equal(
    refused(
      { command: "emulator -avd Pixel_10" },
      `    Dev Phone (${BOOTED}) (Shutdown)`,
    ),
    false,
  );
  const missingTools =
    'xcrun: error: unable to find utility "simctl", not a developer tool or in PATH';
  assert.equal(
    refused(
      { command: "emulator -avd Pixel_10" },
      "",
      "Bash",
      72,
      missingTools,
    ),
    false,
  );
  assert.equal(
    refused(
      { command: "emulator -avd Pixel_10" },
      "",
      "Bash",
      1,
      "list failed",
    ),
    true,
  );
  assert.equal(
    refused(
      { command: `xcrun simctl boot ${OTHER}` },
      "",
      "Bash",
      72,
      missingTools,
    ),
    true,
  );
  assert.equal(
    refused({ command: `xcrun simctl boot ${OTHER}` }, "", "Bash", 1),
    true,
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
