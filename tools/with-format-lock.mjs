import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

const WAIT_SECONDS = Number(process.env.FORMAT_LOCK_WAIT_SECONDS ?? 30);
const SQLITE_BUSY = 5;

const [commonDir, script] = process.argv.splice(2);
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
  process.on("exit", () => lock.close());
  await import(pathToFileURL(script).href);
} else {
  console.error(
    "pre-commit: not committed, because another worktree is still formatting. Try again.",
  );
  process.exitCode = 1;
}
