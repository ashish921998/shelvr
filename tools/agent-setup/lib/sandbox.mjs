import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";

// Claude Code writes to many hidden folders in the home folder, so this closes the person's own files instead.
const home = homedir().replace(/[.\\]/g, "\\$&");
export const trialSandbox = `(version 1)(allow default)
(deny file-write*
  (regex #"^${home}/[^.]")
  (regex #"^${home}/\\.(agents|codex|grok|factory|ssh|aws|config/gh|zsh|bash|profile|gitconfig)")
  (regex #"^${home}/\\.claude/(skills|hooks|mods|plugins|scheduled-tasks|settings|CLAUDE|pstack-models)"))
(allow file-write* (subpath "${homedir()}/Library"))`;

export const runPushedCode = (run, args, options = {}) =>
  spawnSync(
    "/usr/bin/sandbox-exec",
    [
      "-p",
      `(version 1)(allow default)(deny network*)(deny file-write*)(allow file-write* (subpath "${realpathSync(run)}") (subpath "${realpathSync(tmpdir())}") (literal "/dev/null"))`,
      process.execPath,
      ...args,
    ],
    { encoding: "utf8", timeout: 60_000, ...options },
  );
