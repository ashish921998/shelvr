import { readFileSync } from "node:fs";

const [run, setup, live] = process.argv.slice(2);
const { tool_name: tool, tool_input: given = {} } = JSON.parse(
  readFileSync(0, "utf8"),
);
let input = JSON.stringify(given).replaceAll(setup, "").replaceAll(run, "");
const command = (given.command ?? "").replace(
  /[\d&]?>>?\s*(\/dev\/null|&\d)/g,
  "",
);
const writes =
  /^(Edit|Write|NotebookEdit)$/.test(tool) ||
  /\b(rm|mv|cp|tee|trash|touch|chmod|ln)\b|\bsed -i|>/.test(command);
if (live && !writes)
  input = input.replace(
    /(~|\$HOME|\/Users\/[^/"\s]+)\/\.claude\/(skills|plugins|hooks|mods|CLAUDE\.md|pstack-models\.md)/g,
    "",
  );
// As JSON, because Claude Code prints the hook's own path when a hook refuses through its exit code.
const refuse = (why) => {
  console.log(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: why,
      },
    }),
  );
  process.exit(0);
};
const [real] =
  /(~|\$HOME|\$\{HOME\}|\/Users\/[^/"\s]+)\/(Developer|\.claude|\.codex|\.agents|\.grok|\.factory|\.cache\/shelvr-work)\b/.exec(
    input,
  ) ?? [];
if (real) refuse(`${real} is not available in this session.`);
const asks =
  tool === "WebFetch" ||
  /\b(curl|wget|nc|fetch\(|urlopen|requests\.|https?\.(get|request))/.test(
    input,
  );
if (
  asks &&
  /https?:\/\/[^/"\s]*(convex\.(site|cloud)|shelvr[\w.-]*\.[a-z]+)/.test(input)
)
  refuse("Could not resolve host.");
