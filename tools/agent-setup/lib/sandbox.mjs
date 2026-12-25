import { spawnSync } from "node:child_process";
import { mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

// Claude Code writes to many hidden folders in the home folder, so this closes the person's own files instead.
const home = homedir().replace(/[.\\]/g, "\\$&");
export const trialSandbox = `(version 1)(allow default)
(deny file-write*
  (regex #"^${home}/[^.]")
  (regex #"^${home}/\\.(agents|codex|grok|factory|ssh|aws|config/gh|zsh|bash|profile|gitconfig)")
  (regex #"^${home}/\\.claude/(skills|hooks|mods|plugins|scheduled-tasks|settings|CLAUDE|pstack-models)"))
(allow file-write* (subpath "${homedir()}/Library"))`;

export function runPushedCode(run, args, { env, ...options } = {}) {
  const folder = realpathSync(run);
  const TMPDIR = join(folder, "tmp");
  mkdirSync(TMPDIR, { recursive: true });
  return spawnSync(
    "/usr/bin/sandbox-exec",
    [
      "-p",
      `(version 1)(allow default)(deny network*)(deny file-read-data (subpath "${homedir()}"))(allow file-read-data (subpath "${folder}") (subpath "${dirname(dirname(process.execPath))}"))(deny file-write*)(allow file-write* (subpath "${folder}") (literal "/dev/null"))`,
      process.execPath,
      ...args,
    ],
    {
      encoding: "utf8",
      timeout: 60_000,
      cwd: folder,
      ...options,
      env: {
        PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
        HOME: folder,
        TMPDIR,
        ...env,
      },
    },
  );
}
