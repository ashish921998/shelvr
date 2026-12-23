import assert from "node:assert/strict";
import { test } from "node:test";

import {
  changedBySession,
  readActivity,
} from "../.claude/hooks/session-files.mjs";

const ROOT = "/repo";
const FILE = "apps/web/src/lib/a.ts";
const NOW = 1_750_000_000;

const line = (seconds, block) =>
  JSON.stringify({
    ...(seconds && { timestamp: new Date(seconds * 1000).toISOString() }),
    message: { content: [block] },
  });
const edit = (path) =>
  line(NOW, { type: "tool_use", name: "Edit", input: { file_path: path } });
const bash = (command, from, to, input = {}) => {
  const id = `${command}@${from}`;
  return [
    line(from, {
      type: "tool_use",
      id,
      name: "Bash",
      input: { command, ...input },
    }),
    ...(to ? [line(to, { type: "tool_result", tool_use_id: id })] : []),
  ];
};

const nothing = [
  line(NOW, null),
  line(NOW, { type: "tool_use", name: "Edit" }),
  line(NOW, { type: "tool_use", name: "Bash", input: { command: null } }),
];
const write = `cat > ${FILE}`;
const cases = [
  ["no tools used", [], [NOW], false],
  ["edited with a tool", [edit(`${ROOT}/${FILE}`)], [NOW + 500], true],
  ["the same path in another checkout", [edit(`/other/${FILE}`)], [NOW], false],
  [
    "written by a command naming it",
    bash(write, NOW, NOW + 9),
    [NOW + 5],
    true,
  ],
  [
    "saved during a slow command that never names it",
    bash("pnpm test", NOW, NOW + 60),
    [NOW + 5],
    false,
  ],
  [
    "named, but saved after that command ended",
    bash(`cat ${FILE}`, NOW, NOW + 1),
    [NOW + 60],
    false,
  ],
  [
    "named, but saved before that command began",
    bash(`cat ${FILE}`, NOW, NOW + 1),
    [NOW - 60],
    false,
  ],
  [
    "written, then reformatted by this session's commit",
    [
      ...bash(write, NOW, NOW + 1),
      ...bash("git commit -am x", NOW + 58, NOW + 62),
    ],
    [NOW + 60],
    true,
  ],
  [
    "saved during a commit but never named",
    bash("git commit -am x", NOW, NOW + 9),
    [NOW + 5],
    false,
  ],
  [
    "written late by a background command",
    bash(write, NOW, NOW + 1, { run_in_background: true }),
    [NOW + 60],
    true,
  ],
  [
    "saved after a background command that named it had finished",
    [
      ...bash(write, NOW, NOW + 1, { run_in_background: true }),
      JSON.stringify({
        type: "queue-operation",
        timestamp: new Date((NOW + 30) * 1000).toISOString(),
        content: `<task-notification>\n<tool-use-id>${write}@${NOW}</tool-use-id>\n<status>completed</status>`,
      }),
    ],
    [NOW + 60],
    false,
  ],
  [
    "read earlier, then saved while an unrelated file was copied",
    [
      ...bash(`cat ${FILE}`, NOW - 60, NOW - 59),
      ...bash("cp notes.txt backup.txt", NOW, NOW + 9),
    ],
    [NOW + 5],
    false,
  ],
  [
    "written late by a command moved to the background partway",
    [
      bash(write, NOW)[0],
      JSON.stringify({
        ...JSON.parse(
          line(NOW + 1, {
            type: "tool_result",
            tool_use_id: `${write}@${NOW}`,
          }),
        ),
        toolUseResult: { backgroundTaskId: "b1" },
      }),
    ],
    [NOW + 60],
    true,
  ],
  [
    "moved in, keeping its old modified time",
    bash("mv a.ts apps/web/src/lib/", NOW, NOW + 2),
    [NOW - 9000, NOW + 1],
    true,
  ],
  [
    "deleted by this session",
    bash(`rm ${FILE}`, NOW, NOW + 1),
    undefined,
    true,
  ],
  [
    "deleted elsewhere after this session read it",
    bash(`cat ${FILE}`, NOW, NOW + 1),
    undefined,
    false,
  ],
  [
    "deleted elsewhere while this session deleted a namesake",
    bash("rm apps/web/src/other/a.ts", NOW, NOW + 1),
    undefined,
    false,
  ],
  [
    "its folder reformatted",
    bash("prettier --write apps/web/src/lib/", NOW, NOW + 9),
    [NOW + 5],
    true,
  ],
  [
    "its folder reformatted from the app folder",
    bash("cd apps/web && prettier --write 'src/**/*.ts'", NOW, NOW + 9),
    [NOW + 5],
    true,
  ],
  [
    "saved while a sibling folder was reformatted",
    bash("prettier --write apps/web/src/other", NOW, NOW + 9),
    [NOW + 5],
    false,
  ],
  [
    "saved while another app's folder of the same name was reformatted",
    bash("prettier --write apps/backend/src/lib", NOW, NOW + 9),
    [NOW + 5],
    false,
  ],
  [
    "saved while tests ran on its folder",
    bash("pnpm vitest apps/web/src/lib", NOW, NOW + 9),
    [NOW + 5],
    false,
  ],
  [
    "its folder moved",
    bash("mv apps/web/src/lib apps/web/src/utils", NOW, NOW + 1),
    undefined,
    true,
  ],
  [
    "deleted from inside its folder",
    bash("cd apps/web/src/lib && rm a.ts", NOW, NOW + 1),
    undefined,
    true,
  ],
  [
    "deleted elsewhere while this session deleted something at the app's root",
    bash("cd apps/web && rm notes.txt", NOW, NOW + 1),
    undefined,
    false,
  ],
  [
    "saved while a command named this app and another app's folder",
    bash(
      "prettier --write apps/android/kit/src apps/web/package.json",
      NOW,
      NOW + 9,
    ),
    [NOW + 5],
    false,
  ],
  [
    "copied in with its folder",
    bash("cp -r fixtures/lib apps/web/src/lib", NOW, NOW + 2),
    [NOW + 1],
    true,
  ],
  [
    "its folder reformatted through the app's folder option",
    bash("pnpm --dir=apps/web exec prettier --write src", NOW, NOW + 9),
    [NOW + 5],
    true,
  ],
  [
    "moved in with a wildcard",
    bash("mv drafts/*.ts apps/web/src/lib/", NOW, NOW + 1),
    [NOW - 9000, NOW + 1],
    true,
  ],
  ["tool entries with parts missing", nothing, [NOW], false],
  ["a command with no timestamp", bash(write, 0), [NOW], false],
  [
    "a broken transcript line before the edit",
    ['{"type":"tool_', edit(`${ROOT}/${FILE}`)],
    [NOW],
    true,
  ],
];

test("a folder called apps inside an app still counts when it is reformatted", async () => {
  const command = "cd apps/web && prettier --write src/apps/admin";
  const activity = await readActivity(bash(command, NOW, NOW + 9));
  const file = "apps/web/src/apps/admin/a.ts";
  assert.equal(changedBySession(activity, file, [ROOT], [NOW + 5]), true);
});

test("a file with a backslash in its name still counts when it is deleted", async () => {
  const command = String.raw`rm 'apps/web/src/a\b.ts'`;
  const activity = await readActivity(bash(command, NOW, NOW + 1));
  const file = String.raw`apps/web/src/a\b.ts`;
  assert.equal(changedBySession(activity, file, [ROOT], undefined), true);
});

for (const [command, rewrites] of [
  ["git log --format=%h -5", false],
  ["gh run list | jq '.[] | format'", false],
  ["prettier --check apps/web/src/other/b.ts", false],
  ["pnpm run format:check", false],
  ["curl --write-out '%{http_code}' localhost", false],
  ["git commit --fixup HEAD", true],
  ["pnpm format", true],
  ["pnpm --dir . format", true],
  ["pnpm -w run format", true],
  ["npm run -s format", true],
  ["pnpm --dir . run format:check", false],
  ["npx prettier -w .", true],
  ["pnpm exec eslint . --fix", true],
  ["swift format -i --recursive .", true],
  ["ktlint -F", true],
])
  test(`a file this session read, saved during \`${command}\`, is ${rewrites ? "" : "not "}this session's`, async () => {
    const activity = await readActivity([
      ...bash(`cat ${FILE}`, NOW - 60, NOW - 59),
      ...bash(command, NOW, NOW + 9),
    ]);
    assert.equal(changedBySession(activity, FILE, [ROOT], [NOW + 5]), rewrites);
  });

for (const [name, lines, times, expected] of cases)
  test(`${name}: ${expected ? "this session's" : "not this session's"}`, async () => {
    const activity = await readActivity(lines);
    assert.equal(changedBySession(activity, FILE, [ROOT], times), expected);
  });
