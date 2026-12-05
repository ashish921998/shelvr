import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { createRepo } from "./temp-repo.mjs";

import {
  changedFilesSince,
  evidenceProblems,
  hasContent,
  hasVisualEvidence,
  isOwnerFile,
  isUiFile,
  ownerApproved,
  section,
  WAIVER_LABEL,
} from "./verify-pr-evidence.mjs";

const template = readFileSync(
  new URL("../.github/pull_request_template.md", import.meta.url),
  "utf8",
);

const SCREEN = "apps/native/src/components/save-card.tsx";
const SHOT = "https://github.com/user-attachments/assets/0b1c2d3e-4f50";

const filled = ({
  evidence = "- CI: https://github.com/o/r/actions/runs/1",
  tail = "",
} = {}) => `## Summary

Before: x. After: y.

## Verification

### What I ran

- \`pnpm --filter native-app check\`: passed

### Evidence

${evidence}

### Review

Nothing to fix.

### Not verified

- Real iPhone
${tail}`;

test("the bare template fails on all four subsections", () => {
  const problems = evidenceProblems(template, []);
  assert.equal(problems.length, 4);
  assert.match(problems[0], /What I ran/);
  assert.match(problems[1], /Evidence/);
  assert.match(problems[2], /Review/);
  assert.match(problems[3], /Not verified/);
});

test("an empty Review section fails", () => {
  const body = filled().replace("Nothing to fix.", "<!-- later -->");
  const problems = evidenceProblems(body, []);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /"### Review" is empty/);
});

test("owner files fail until approved; other files do not", () => {
  const files = ["apps/backend/convex/subscriptions.ts"];
  assert.match(evidenceProblems(filled(), files)[0], /\/approve/);
  assert.deepEqual(
    evidenceProblems(filled(), files, [], { approved: true }),
    [],
  );
  assert.deepEqual(
    evidenceProblems(filled(), ["apps/backend/convex/items.ts"]),
    [],
  );
});

test("a dependency bot skips the description but not the owner gate", () => {
  const bot = { author: "renovate[bot]" };
  assert.deepEqual(evidenceProblems("", ["package.json"], [], bot), []);
  const problems = evidenceProblems("", [".github/workflows/ci.yml"], [], bot);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /\/approve/);
});

test("an approval counts only from the owner and only for the commit it names", () => {
  const head = "34b374cf0a1b2c3d4e5f60718293a4b5c6d7e8f9";
  const said = (login, body) => ({ user: { login }, body });
  assert.equal(
    ownerApproved([said("ash", "/approve 34b374cf")], "ash", head),
    true,
  );
  assert.equal(
    ownerApproved([said("ash", "  /APPROVE 34B374CF0A1B ")], "ash", head),
    true,
  );
  assert.equal(
    ownerApproved([said("ash", "/approve ee774599")], "ash", head),
    false,
  );
  assert.equal(
    ownerApproved([said("bot", "/approve 34b374cf")], "ash", head),
    false,
  );
  assert.equal(
    ownerApproved([said("ash", "/approve 34b37")], "ash", head),
    false,
  );
  assert.equal(
    ownerApproved([said("ash", "looks good, /approve 34b374cf")], "ash", head),
    false,
  );
  assert.equal(
    ownerApproved(
      [said("ash", "/approve ee774599"), said("ash", "/approve 34b374cf")],
      "ash",
      head,
    ),
    true,
  );
  assert.equal(ownerApproved([], "ash", head), false);
});

test("the owner paths cover billing, auth, release and CI", () => {
  for (const path of [
    "apps/backend/convex/subscriptions.ts",
    "apps/backend/convex/http.ts",
    "apps/backend/convex/users.ts",
    "apps/backend/convex/auth.config.ts",
    "apps/backend/convex/model/auth.ts",
    "apps/backend/convex/model/publicFunctions.ts",
    "apps/native/src/lib/entitlement.ts",
    "apps/native/src/lib/revenuecat-sync.ts",
    "apps/native/src/lib/paywall-funnel.ts",
    "apps/native/src/lib/onboarding-paywall.ts",
    "apps/native/src/lib/plan-gate.ts",
    "apps/native/src/lib/trial-reminder.ts",
    "apps/native/src/app/(app)/paywall.tsx",
    "apps/native/src/app/(app)/plan-gate.tsx",
    "apps/native/src/lib/purchase-before-sign-in.ts",
    "apps/native/src/lib/manage-subscription.ts",
    "apps/native/src/lib/list-gate.ts",
    "apps/backend/convex/freeSaves.ts",
    "apps/native/eas.json",
    "apps/native/app.config.js",
    "apps/native/released-builds.json",
    "apps/ios/Config/Release.xcconfig",
    "apps/ios/Config/Shelvr.entitlements",
    "apps/ios/ShelvrKit/Sources/ShelvrKit/Auth/AuthSession.swift",
    "apps/ios/ShelvrKit/Sources/ShelvrKit/Backend.swift",
    "apps/ios/ShelvrKit/Sources/ShelvrKit/AppEnvironment.swift",
    "apps/ios/ShelvrKit/Package.swift",
    "apps/ios/ShelvrKit/Package@swift-6.0.swift",
    "apps/ios/ShelvrKit/package@swift-6.swift",
    "apps/ios/ShelvrKit/Sources/ShelvrKit/auth/AuthSession.swift",
    "apps/ios/Shelvr.xcodeproj/project.pbxproj",
    "apps/android/settings.gradle.kts",
    "apps/android/build.gradle.kts",
    "apps/android/gradle.properties",
    "apps/android/gradle/libs.versions.toml",
    "apps/android/gradle/wrapper/gradle-wrapper.properties",
    "apps/android/app/build.gradle.kts",
    "apps/android/app/proguard-rules.pro",
    "apps/android/app/src/main/AndroidManifest.xml",
    "apps/android/gradlew",
    "apps/android/gradlew.bat",
    "apps/android/app/src/main/kotlin/app/shelvr/save/KeystoreSecretStore.kt",
    "apps/android/app/src/main/kotlin/app/shelvr/save/ConvexSession.kt",
    "apps/android/app/src/main/res/xml/data_extraction_rules.xml",
    "apps/android/kit/src/main/kotlin/app/shelvr/kit/auth/AuthSession.kt",
    "apps/android/kit/src/main/kotlin/app/shelvr/kit/Backend.kt",
    "apps/android/kit/src/main/kotlin/app/shelvr/kit/AppEnvironment.kt",
    ".github/workflows/ci.yml",
    ".github/actions/secure-review/action.yml",
    ".github/CODEOWNERS",
    "tools/verify-pr-evidence.mjs",
  ]) {
    assert.equal(isOwnerFile(path), true, path);
  }
  for (const path of [
    "apps/backend/convex/items.ts",
    "apps/backend/convex/model/authHelpers.ts",
    "apps/backend/convex/subscriptions.test.ts",
    "apps/native/src/lib/entitlement-copy.ts",
    "apps/native/src/lib/paywall-funnel.test.ts",
    "apps/native/src/app/(app)/settings.tsx",
    "docs/architecture/local-qa.md",
    "apps/ios/ShelvrKit/Sources/ShelvrKit/Copy.swift",
    "apps/ios/ShelvrKit/Tests/ShelvrKitTests/AuthSessionTests.swift",
    "apps/ios/ShelvrKit/Sources/ShelvrKit/AppEnvironmentX.swift",
    "apps/ios/Shelvr/SignInView.swift",
    "apps/android/app/src/main/kotlin/app/shelvr/save/Screens.kt",
    "apps/android/kit/src/test/kotlin/app/shelvr/kit/auth/AuthSessionTest.kt",
    "apps/android/kit/build.gradle.kts",
    "apps/android/README.md",
  ]) {
    assert.equal(isOwnerFile(path), false, path);
  }
});

test("a body with no Verification section fails", () => {
  assert.match(
    evidenceProblems("Fixes the thing.", [])[0],
    /no "## Verification"/,
  );
  assert.equal(evidenceProblems(null, []).length, 1);
});

test("a heading that only starts with the title does not count", () => {
  const body = filled().replace("## Verification", "## Verification pending");
  assert.match(evidenceProblems(body, [])[0], /no "## Verification"/);
});

test("a filled-in backend change passes without screenshots", () => {
  assert.deepEqual(
    evidenceProblems(filled(), ["apps/backend/convex/items.ts"]),
    [],
  );
});

test("pasted output in a code fence counts as evidence content", () => {
  const body = filled({ evidence: "```\n# pass 101\n```" });
  assert.deepEqual(evidenceProblems(body, []), []);
});

test("placeholders and nested headings are not content", () => {
  assert.equal(hasContent("- [ ] "), false);
  assert.equal(hasContent("#### TODO"), false);
  assert.equal(hasContent("TBD"), false);
  assert.equal(hasContent("TODO: run checks later"), false);
  assert.equal(hasContent("- **TODO**"), false);
  assert.equal(hasContent("> ### TODO"), false);
  assert.equal(hasContent("- ### TODO"), false);
  assert.equal(hasContent("- [ ] TBD"), false);
  assert.equal(hasContent("Nothing"), true);
  const body = filled({ evidence: "#### TODO" });
  assert.match(evidenceProblems(body, [])[0], /Evidence/);
});

test("a UI change without a screenshot fails and names the files", () => {
  const problems = evidenceProblems(filled(), [SCREEN]);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /save-card\.tsx/);
});

test("a UI change with an uploaded screenshot under Evidence passes", () => {
  const body = filled({ evidence: `<img width="300" src="${SHOT}" />` });
  assert.deepEqual(evidenceProblems(body, [SCREEN]), []);
});

test("a screenshot outside the Evidence section does not count", () => {
  const body = filled({
    tail: `\n## Extra\n\n![badge](https://img.shields.io/x.png)`,
  });
  assert.equal(evidenceProblems(body, [SCREEN]).length, 1);
});

test("the waiver label passes a UI change; a sentence alone does not", () => {
  const body = filled({
    evidence: "No UI change: renames a prop, the screen is identical.",
  });
  const problems = evidenceProblems(body, [SCREEN]);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /gh pr edit --add-label no-ui-change/);
  assert.deepEqual(evidenceProblems(body, [SCREEN], [WAIVER_LABEL]), []);
});

test("malformed or non-image links are not visual evidence", () => {
  assert.equal(hasVisualEvidence("![badge](not-a-url.png)"), false);
  assert.equal(
    hasVisualEvidence("https://github.com/user-attachments/files/123/log.txt"),
    false,
  );
  assert.equal(hasVisualEvidence("https://x.dev/a.png.exe"), false);
  assert.equal(hasVisualEvidence('<img src="https://x.dev/a.png.exe">'), false);
  assert.equal(
    hasVisualEvidence("  ```\n  ![shot](https://x.dev/a.png)\n  ```"),
    false,
  );
  assert.equal(
    hasVisualEvidence("```\n![shot](https://x.dev/a.png)\n```"),
    false,
  );
  assert.equal(
    hasVisualEvidence("<!-- ![shot](https://x.dev/a.png) -->"),
    false,
  );
  assert.equal(hasVisualEvidence("see https://github.com/o/r/pull/1"), false);
  assert.equal(
    hasVisualEvidence("<!-- hidden\n![shot](https://x.dev/a.png)"),
    false,
  );
});

test("media inside an indented or quoted code block is not evidence", () => {
  const indented = filled({
    evidence: "Output:\n\n    ![shot](https://x.dev/a.png)",
  });
  assert.equal(evidenceProblems(indented, [SCREEN]).length, 1);
  const quotedFence = filled({
    evidence: '> ```html\n> <img src="https://x.dev/a.png">\n> ```',
  });
  assert.equal(evidenceProblems(quotedFence, [SCREEN]).length, 1);
  const quotedList = filled({
    evidence: "- log:\n\n  > ```\n  > ![shot](https://x.dev/a.png)\n  > ```",
  });
  assert.equal(evidenceProblems(quotedList, [SCREEN]).length, 1);
});

test("a comment marker inside a code fence hides nothing after it", () => {
  const body = filled({
    evidence:
      "```html\n<!-- rendered by the share page\n<p>ok</p>\n```\n\n" +
      `![share page](${SHOT})`,
  });
  assert.deepEqual(evidenceProblems(body, [SCREEN]), []);
  assert.equal(section(body, "Not verified").trim(), "- Real iPhone");
});

test("what GitHub renders around a comment still counts", () => {
  assert.ok(
    hasVisualEvidence("<!<!-- x -->-- ![shot](https://x.dev/a.png) -->"),
  );
  assert.ok(hasVisualEvidence("![badge](https://x.dev/a.png"));
});

test("empty markup is not content", () => {
  assert.equal(hasContent("<div></div>"), false);
  assert.equal(hasContent("<p>\n</p>"), false);
  assert.equal(hasContent("- <span></span>"), false);
  assert.equal(hasContent("<p>ran the suite</p>"), true);
  assert.equal(hasContent(`<img src="${SHOT}">`), true);
  const empty = filled({ evidence: "<div></div>" });
  assert.match(evidenceProblems(empty, [])[0], /Evidence/);
});

test("an HTML link to a screenshot counts as evidence", () => {
  const body = filled({
    evidence: '<a href="https://x.dev/home.png">home screen</a>',
  });
  assert.deepEqual(evidenceProblems(body, [SCREEN]), []);
  assert.ok(hasVisualEvidence(`<p><a href='${SHOT}'>recording</a></p>`));
  assert.equal(
    hasVisualEvidence('<a href="https://github.com/o/r/pull/1">pr</a>'),
    false,
  );
  assert.equal(
    hasVisualEvidence('<!-- <a href="https://x.dev/home.png">x</a> -->'),
    false,
  );
});

test("a > inside a quoted attribute does not end the tag", () => {
  const body = filled({
    evidence: '<img alt="Before > After" src="https://x.dev/home.png">',
  });
  assert.deepEqual(evidenceProblems(body, [SCREEN]), []);
  assert.equal(hasContent("<span title='a > b'></span>"), false);
});

test("a shorter fence inside a longer one stays quoted", () => {
  const quoted = "````\n```\n![shot](https://x.dev/a.png)\n````";
  assert.equal(hasVisualEvidence(quoted), false);
  const body = filled({ evidence: quoted });
  assert.equal(evidenceProblems(body, [SCREEN]).length, 1);
  const fakeSections = `## Summary\n\n\`\`\`\`\n\`\`\`\n${filled()}\n\`\`\`\``;
  assert.match(evidenceProblems(fakeSections, [])[0], /no "## Verification"/);
});

test("markdown images, video, and media links count as evidence", () => {
  assert.ok(hasVisualEvidence('[recording](https://x.dev/a.mp4 "demo")'));
  assert.ok(hasVisualEvidence("Home tab: https://x.dev/a.png."));
  assert.ok(hasVisualEvidence("Before https://x.dev/a.png, after."));
  assert.ok(hasVisualEvidence("![home](https://x.dev/a.jpg)"));
  assert.ok(hasVisualEvidence(`![home](${SHOT})`));
  assert.ok(hasVisualEvidence("[recording](https://cdn.example.com/demo.mp4)"));
  assert.ok(hasVisualEvidence('<video src="https://x.dev/v.mp4"></video>'));
  assert.ok(
    hasVisualEvidence(
      "https://raw.githubusercontent.com/o/r/pr-assets/122/home.jpg",
    ),
  );
});

test("which files count as UI", () => {
  for (const path of [
    "apps/native/src/app/(app)/(tabs)/(home)/index.tsx",
    "apps/native/src/unistyles.ts",
    "apps/native/src/lib/motion.ts",
    "apps/native/src/lib/tab-bar-motion.ts",
    "apps/native/src/lib/header-layout.ts",
    "apps/native/src/lib/appearance.ts",
    "apps/native/src/lib/onboarding-labels.ts",
    "apps/native/src/lib/onboarding-demo.ts",
    "apps/native/src/lib/tab-stack-chrome.ts",
    "apps/native/src/components/splash/timeline.ts",
    "apps/web/src/lib/motion.ts",
    "apps/native/src/locales/en.json",
    "apps/native/locales/en.json",
    "apps/native/assets/icon.png",
    "apps/native/app.json",
    "apps/native/app.config.js",
    "apps/native/modules/progressive-blur/ios/ProgressiveBlurView.swift",
    "apps/native/modules/recent-saves-widget/android/src/main/res/values-fr/strings.xml",
    "apps/backend/convex/model/notificationTranslations.json",
    "apps/web/src/components/Hero.tsx",
    "apps/ios/Shelvr/SignInView.swift",
    "apps/ios/Shelvr/Assets.xcassets/AppIcon.appiconset/icon.png",
  ]) {
    assert.ok(isUiFile(path), path);
  }
  for (const path of [
    "apps/native/src/components/save-card.test.tsx",
    "apps/native/src/locales/message-types.ts",
    "apps/native/assets/fonts/crimson-pro-license.json",
    "apps/native/src/lib/format.ts",
    "apps/backend/convex/items.ts",
    ".github/workflows/ci.yml",
    "apps/ios/ShelvrKit/Sources/ShelvrKit/Copy.swift",
  ]) {
    assert.ok(!isUiFile(path), path);
  }
});

test("a waiver line cannot swallow the next heading", () => {
  const body = filled({ evidence: "No UI change:" });
  assert.equal(evidenceProblems(body, [SCREEN]).length, 1);
});

test("a subsection ends at the next heading of its level", () => {
  const body =
    "## Verification\n### What I ran\nran it\n### Not verified\nnothing\n## Other";
  assert.equal(section(body, "What I ran").trim(), "ran it");
  assert.equal(section(body, "not verified:").trim(), "nothing");
  assert.equal(section(body, "Missing"), null);
});

test("moving an owner file out of its path still lists the owner path", () => {
  const { dir, git, commit, remove } = createRepo("pr-evidence-rename-");
  try {
    const held =
      "apps/android/app/src/main/kotlin/app/shelvr/save/ConvexSession.kt";
    commit("base", { [held]: "class ConvexSession\n".repeat(40) });
    const base = git("rev-parse", "HEAD").trim();
    const moved = "apps/android/app/src/main/kotlin/app/shelvr/save/Session.kt";
    git("mv", held, moved);
    commit("move");
    const files = changedFilesSince(base, "HEAD", dir);
    assert.deepEqual(files.sort(), [held, moved]);
  } finally {
    remove();
  }
});

test("an edit made before the backend move is reported at its own path and needs the owner", () => {
  const { dir, git, commit, remove } = createRepo("pr-evidence-premove-");
  try {
    const owner = "apps/native/convex/model/publicFunctions.ts";
    const ui = "apps/native/convex/model/notificationTranslations.json";
    commit("base", { [owner]: "export const A = 1;\n", [ui]: "{}\n" });
    const base = git("rev-parse", "HEAD").trim();
    commit("edit", { [owner]: "export const A = 2;\n", [ui]: '{"a":1}\n' });
    const files = changedFilesSince(base, "HEAD", dir);
    assert.deepEqual(files.sort(), [ui, owner]);
    assert.ok(isOwnerFile(owner));
    assert.ok(isUiFile(ui));
    assert.match(
      evidenceProblems(filled(), files)[0],
      new RegExp(`\\(${owner}\\)`),
    );
  } finally {
    remove();
  }
});

test("the backend move names each owner file once, at its real path", () => {
  const { dir, git, commit, remove } = createRepo("pr-evidence-move-");
  try {
    const old = "apps/native/convex/model/publicFunctions.ts";
    commit("base", { [old]: "export const A = 1;\n".repeat(40) });
    const base = git("rev-parse", "HEAD").trim();
    mkdirSync(join(dir, "apps/backend"), { recursive: true });
    git("mv", "apps/native/convex", "apps/backend/convex");
    commit("move");
    const files = changedFilesSince(base, "HEAD", dir);
    const message = evidenceProblems(filled(), files)[0];
    const named = message.match(/\(([^)]+)\)/)[1].split(", ");
    assert.deepEqual(named.sort(), files.sort());
    assert.equal(new Set(named).size, named.length);
  } finally {
    remove();
  }
});
