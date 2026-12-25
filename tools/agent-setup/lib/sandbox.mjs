import { spawnSync } from "node:child_process";
import { mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

// Claude Code writes to many hidden folders in the home folder, so this closes the person's own files instead.
const home = realpathSync(homedir());
const inHome = home.replace(/[.\\]/g, "\\$&");
export const trialSandbox = `(version 1)(allow default)
(deny file-write*
  (regex #"^${inHome}/[^.]")
  (regex #"^${inHome}/\\.(agents|codex|grok|factory|ssh|aws|config/gh|zsh|bash|profile|gitconfig)")
  (regex #"^${inHome}/\\.claude/(skills|hooks|mods|plugins|scheduled-tasks|settings|CLAUDE|pstack-models)"))
(deny file-read-data file-write*
  (regex #"^${inHome}/\\.(ssh|aws|gnupg|netrc|convex|config/gh)(/|$)"))
(allow file-write* (subpath "${home}/Library"))`;

export function runPushedCode(run, args, { env, ...options } = {}) {
  const folder = realpathSync(run);
  const TMPDIR = join(folder, "tmp");
  mkdirSync(TMPDIR, { recursive: true });
  const result = spawnSync(
    "/usr/bin/sandbox-exec",
    [
      "-p",
      `(version 1)(allow default)(deny network*)(deny file-read-data (subpath "${home}"))(allow file-read-data (subpath "${folder}") (literal "${process.execPath}") (subpath "${join(dirname(dirname(process.execPath)), "lib")}"))(deny file-write*)(allow file-write* (subpath "${folder}") (literal "/dev/null"))`,
      process.execPath,
      ...args,
    ],
    {
      encoding: "utf8",
      timeout: 60_000,
      killSignal: "SIGKILL",
      detached: true,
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
  if (!result.pid) return result;
  try {
    process.kill(-result.pid, "SIGKILL");
  } catch (error) {
    if (!["ESRCH", "EPERM"].includes(error.code)) throw error;
  }
  return result;
}
