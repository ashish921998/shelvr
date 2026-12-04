import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { createRepo } from "./temp-repo.mjs";

const HOOK = fileURLToPath(new URL("../.husky/pre-push", import.meta.url));

test("the pre-push hook refuses whitespace errors and conflict markers in a branch push only", (t) => {
  const remote = createRepo("pre-push-remote-");
  const work = createRepo("pre-push-work-");
  const hooks = mkdtempSync(join(tmpdir(), "pre-push-hooks-"));
  t.after(() => {
    remote.remove();
    work.remove();
    rmSync(hooks, { recursive: true, force: true });
  });

  // Husky starts the hook with `sh -e`; so does this stand-in.
  writeFileSync(
    join(hooks, "pre-push"),
    `#!/bin/sh\nexec sh -e "${HOOK}" "$@"\n`,
  );
  chmodSync(join(hooks, "pre-push"), 0o755);
  work.git("config", "core.hooksPath", hooks);
  work.git("remote", "add", "origin", remote.dir);

  const accepted = (refspec) => {
    try {
      work.git("push", "--quiet", "origin", refspec);
      return true;
    } catch {
      return false;
    }
  };
  const expectPush = (what, refspec, ok) =>
    assert.equal(
      accepted(refspec),
      ok,
      `Pushing ${what} (${refspec}) should be ${ok ? "accepted" : "refused"}.`,
    );

  work.commit("first", { "a.txt": "one\n" });
  expectPush("a clean new branch", "main:feature", true);
  work.commit("second", { "a.txt": "one\ntwo\n" });
  expectPush("a clean update", "main:feature", true);

  work.commit("trailing", { "a.txt": "one\ntwo \n" });
  const trailing = work.git("rev-parse", "HEAD").trim();
  expectPush("trailing whitespace", "main:feature", false);
  expectPush(
    "trailing whitespace to a new branch by commit ID",
    `${trailing}:refs/heads/by-id`,
    false,
  );
  expectPush("trailing whitespace to a tag", `${trailing}:refs/tags/t1`, true);

  work.commit("fixed", { "a.txt": "one\ntwo\n" });
  expectPush("a fix on top of the bad commit", "main:feature", true);

  work.commit("conflict", {
    "b.txt": "<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> other\n",
  });
  expectPush("a leftover conflict marker", "main:feature", false);
  expectPush("a branch delete", ":refs/heads/feature", true);
});
