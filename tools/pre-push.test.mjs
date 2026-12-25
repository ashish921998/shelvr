import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { createRepo } from "./temp-repo.mjs";

const HOOKS = fileURLToPath(new URL("../.husky/_", import.meta.url));
const ATTRIBUTES = readFileSync(
  new URL("../.gitattributes", import.meta.url),
  "utf8",
);

test("the pre-push hook refuses whitespace errors and conflict markers in a branch push only", (t) => {
  const remote = createRepo("pre-push-remote-");
  const fork = createRepo("pre-push-fork-");
  const work = createRepo("pre-push-work-");
  t.after(() => {
    remote.remove();
    fork.remove();
    work.remove();
  });

  work.git("remote", "add", "origin", remote.dir);
  work.git("remote", "add", "fork", fork.dir);

  const push = (refspec, to = "origin") =>
    work.attempt(
      ...["-c", `core.hooksPath=${HOOKS}`],
      ...["push", "--quiet", to, refspec],
    );
  const expectPush = (what, refspec, ok) => {
    const { status, stderr } = push(refspec);
    assert.equal(
      status === 0,
      ok,
      `Pushing ${what} (${refspec}) should be ${ok ? "accepted" : "refused"}. ${stderr}`,
    );
    if (!ok) {
      assert.match(stderr, /trailing whitespace|leftover conflict marker/);
    }
  };

  const head = () => work.git("rev-parse", "HEAD").trim();

  work.commit("first", { "a.txt": "one\n" });
  expectPush("a clean new branch", "main:feature", true);
  work.commit("second", { "a.txt": "one\ntwo\n" });
  const second = head();
  expectPush("a clean update", "main:feature", true);

  work.commit("trailing", { "a.txt": "one\ntwo \n" });
  const trailing = head();
  expectPush("trailing whitespace", "main:feature", false);
  expectPush(
    "trailing whitespace to a new branch by commit ID",
    `${trailing}:refs/heads/by-id`,
    false,
  );
  expectPush("trailing whitespace to a tag", `${trailing}:refs/tags/t1`, true);
  work.commit("fixed", { "a.txt": "one\ntwo\n" });
  expectPush("a bad commit with a fix on top", "main:feature", false);
  work.git("reset", "--quiet", "--hard", second);

  work.git("switch", "--quiet", "-c", "upstream");
  work.commit("upstream", { "licence.txt": "text \n" });
  work.git("push", "--quiet", "origin", "upstream:trunk");
  work.git("switch", "--quiet", "main");
  work.commit("third", { "a.txt": "one\ntwo\nthree\n" });
  work.git("merge", "--quiet", "--no-edit", "origin/trunk");
  expectPush("trunk merged in with an old bad line", "main:feature", true);
  assert.equal(
    push("main:feature", "fork").status,
    0,
    "Pushing to a remote with no tracking refs should check only commits no remote has.",
  );

  work.commit("exempt", {
    ".gitattributes": ATTRIBUTES,
    "patches/a.patch": "--- a\n+++ b\n@@ -1,2 +1,2 @@\n \n-old\n+new\n",
    "fonts/Font-OFL.txt": "licence \n",
  });
  expectPush(
    "a patch and a licence the attributes exempt",
    "main:feature",
    true,
  );

  work.git("switch", "--quiet", "-c", "topic", second);
  work.commit("topic", { "c.txt": "topic\n" });
  expectPush("another clean branch", "topic:topic", true);
  work.git("rebase", "--quiet", "origin/trunk");
  expectPush("that branch rebased onto trunk", "+topic:topic", true);
  work.git("switch", "--quiet", "main");

  work.git("switch", "--quiet", "-c", "side");
  work.commit("side", { "café.txt": "side\n" });
  work.git("switch", "--quiet", "main");
  work.commit("main side", { "café.txt": "main\n" });
  assert.throws(() => work.git("merge", "--quiet", "side"));
  work.git("add", "café.txt");
  work.git("commit", "--quiet", "--no-edit");
  expectPush("a merge committed with conflict markers", "main:feature", false);
  work.git("reset", "--quiet", "--hard", "HEAD~1");

  work.commit("conflict", {
    "b.txt": "<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> other\n",
  });
  expectPush("a leftover conflict marker", "main:feature", false);
  expectPush("a branch delete", ":refs/heads/feature", true);
});
