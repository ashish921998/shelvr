import { spawn } from "node:child_process";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const WAIT_SECONDS = Number(process.env.FORMAT_LOCK_WAIT_SECONDS ?? 30);
const SQLITE_BUSY = 5;

const [commonDir, command] = process.argv.slice(2);
const lock = new DatabaseSync(join(commonDir, "format-lock.sqlite"));

function acquire(seconds) {
  lock.exec(`PRAGMA busy_timeout = ${seconds * 1000}`);
  try {
    lock.exec("BEGIN EXCLUSIVE");
    return true;
  } catch (error) {
    if (error.errcode !== SQLITE_BUSY) throw error;
    return false;
  }
}

function acquireOrWait() {
  if (acquire(0)) return true;
  console.error(
    `pre-commit: waiting up to ${WAIT_SECONDS} seconds for another worktree to finish formatting.`,
  );
  return acquire(WAIT_SECONDS);
}

if (acquireOrWait()) {
  const child = spawn(command, {
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"]) {
    process.on(signal, () => child.kill(signal));
  }
  child.on("error", (error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
  child.on("close", (code) => {
    lock.close();
    process.exitCode = code || (code === 0 ? 0 : 1);
  });
} else {
  console.error(
    "pre-commit: not committed, because another worktree is still formatting. Try again.",
  );
  process.exitCode = 1;
}
