import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { matchesGlob } from "node:path";
import { runInNewContext } from "node:vm";
import { parse } from "yaml";

test("workflows execute immutable action revisions", () => {
  for (const file of readdirSync(".github/workflows")) {
    const source = readFileSync(`.github/workflows/${file}`, "utf8");
    for (const [, action] of source.matchAll(/uses:\s*(\S+)/g)) {
      assert.match(
        action,
        /^(?:[\w.-]+\/[\w./-]+@[a-f0-9]{40}|\.\/\.secure-review-tooling\/(?:\.github\/actions\/secure-review|runtime\/(?:droid|claude)))$/,
        `${file}: ${action}`,
      );
    }
    assert.doesNotMatch(
      source,
      /plugin_marketplaces:/,
      `${file}: remote plugin source`,
    );
  }
});

test("Claude review verifies the published Bun checksum inside its download retry loop", () => {
  const source = readFileSync(
    ".github/workflows/claude-code-review.yml",
    "utf8",
  );
  const retryLoop = source.match(
    /for attempt in 1 2 3; do([\s\S]*?)\n\s+done/,
  )?.[1];
  assert.ok(retryLoop);
  assert.match(
    retryLoop,
    /--clobber &&\s+echo "bf8ccbfb2b0b80159e0f9a6d15c55317add8077534dbc6130a3edb52fccb395c  \$RUNNER_TEMP\/review-bun\.zip" \| sha256sum --check --status; then\s+break/,
  );
});

test("review preparations pin every upstream checkout and run before secrets are supplied", () => {
  const wrapper = readFileSync(
    ".github/actions/secure-review/action.yml",
    "utf8",
  );
  assert.doesNotMatch(wrapper, /factory_api_key|oauth_token|secrets\./);
  const repositories = [...wrapper.matchAll(/repository: (\S+)\s+ref: (\S+)/g)];
  assert.equal(repositories.length, 3);
  for (const [, repository, ref] of repositories)
    assert.match(ref, /^[a-f0-9]{40}$/, repository);
  for (const name of ["droid", "claude", "claude-code-review"]) {
    const source = readFileSync(`.github/workflows/${name}.yml`, "utf8");
    const preparation = source.indexOf(
      "uses: ./.secure-review-tooling/.github/actions/secure-review",
    );
    const runtime = source.indexOf("uses: ./.secure-review-tooling/runtime/");
    assert.match(
      source,
      /repository:.*github\.repository.*\s+ref: [a-f0-9]{40}\s+path: \.secure-review-tooling/,
    );
    assert.notEqual(preparation, -1);
    assert.notEqual(runtime, -1);
    assert.ok(preparation < runtime);
    assert.match(source, /fetch-depth: 1\s+persist-credentials: false/);
  }
});

test("tag-triggered paid agents require an authorized author before job execution", () => {
  for (const name of ["claude", "droid"]) {
    const source = readFileSync(`.github/workflows/${name}.yml`, "utf8");
    assert.match(source, /github\.actor == github\.repository_owner/);
    assert.match(source, /OWNER.*MEMBER.*COLLABORATOR/);
    assert.match(source, /author_association/);
  }
});

for (const name of ["claude", "droid"]) {
  test(`${name} only starts authorization for a mention on the triggering event`, () => {
    const { jobs, on } = parse(
      readFileSync(`.github/workflows/${name}.yml`, "utf8"),
    );
    const fields = {
      issue_comment: ["comment", "body"],
      pull_request_review_comment: ["comment", "body"],
      pull_request_review: ["review", "body"],
      issues: ["issue", "body", "title"],
      pull_request: ["pull_request", "body", "title"],
    };
    const expected = [
      "issue_comment",
      "pull_request_review_comment",
      "pull_request_review",
      "issues",
    ];
    if (name === "droid") expected.push("pull_request");
    assert.deepEqual(Object.keys(on).sort(), expected.sort());
    for (const event_name of expected) {
      const [object, ...keys] = fields[event_name];
      for (const key of keys) {
        const matches = (value) =>
          runInNewContext(jobs.authorize.if, {
            github: { event_name, event: { [object]: { [key]: value } } },
            contains: (text, tag) => (text ?? "").toLowerCase().includes(tag),
          });
        assert.equal(matches("no request"), false, event_name);
        assert.equal(matches(`please @${name} review`), true, event_name);
      }
    }
  });

  test(`${name} rejects fork PRs before the secret-bearing job runs`, async () => {
    const source = readFileSync(`.github/workflows/${name}.yml`, "utf8");
    assert.match(
      source,
      new RegExp(
        `${name}:\\s+needs: authorize\\s+if: \\|\\s+needs\\.authorize\\.outputs\\.allowed == 'true' &&`,
      ),
    );
    const authorization = source.split(`\n  ${name}:`)[0];
    assert.doesNotMatch(authorization, /secrets\.|checkout@|write/);
    const script = authorization.match(/script: \|\n([\s\S]+)$/)?.[1];
    assert.ok(script);

    const events = [
      { eventName: "pull_request", payload: { pull_request: { number: 42 } } },
      {
        eventName: "pull_request_review",
        payload: { pull_request: { number: 42 } },
      },
      {
        eventName: "pull_request_review_comment",
        payload: { pull_request: { number: 42 } },
      },
      {
        eventName: "issue_comment",
        payload: { issue: { number: 42, pull_request: {} } },
      },
    ];
    for (const event of events) {
      for (const origin of ["ashish921998/shelvr", "outsider/shelvr", null]) {
        const outputs = [];
        const requests = [];
        await runInNewContext(`(async () => { ${script} })()`, {
          context: {
            ...event,
            repo: { owner: "ashish921998", repo: "shelvr" },
          },
          github: {
            rest: {
              pulls: {
                get: async (request) => {
                  requests.push(request);
                  return {
                    data: {
                      head: { repo: origin ? { full_name: origin } : null },
                    },
                  };
                },
              },
            },
          },
          core: { setOutput: (...output) => outputs.push(output) },
        });
        assert.deepEqual(outputs, [
          ["allowed", String(origin === "ashish921998/shelvr")],
        ]);
        assert.equal(requests.length, 1);
        assert.equal(requests[0].pull_number, 42);
        assert.equal(requests[0].owner, "ashish921998");
        assert.equal(requests[0].repo, "shelvr");
      }
    }

    for (const event of [
      { eventName: "issues", payload: { issue: { number: 42 } } },
      { eventName: "issue_comment", payload: { issue: { number: 42 } } },
      { eventName: "pull_request_review_comment", payload: {} },
    ]) {
      const outputs = [];
      await runInNewContext(`(async () => { ${script} })()`, {
        context: event,
        github: {},
        core: { setOutput: (...output) => outputs.push(output) },
      });
      assert.deepEqual(outputs, [
        ["allowed", String(event.eventName !== "pull_request_review_comment")],
      ]);
    }

    const outputs = [];
    await assert.rejects(
      runInNewContext(`(async () => { ${script} })()`, {
        context: {
          ...events[0],
          repo: { owner: "ashish921998", repo: "shelvr" },
        },
        github: {
          rest: {
            pulls: {
              get: async () => {
                throw new Error("Unavailable");
              },
            },
          },
        },
        core: { setOutput: (...output) => outputs.push(output) },
      }),
      /Unavailable/,
    );
    assert.deepEqual(outputs, []);
  });
}

const workflows = () =>
  readdirSync(".github/workflows").map((file) => [
    file,
    parse(readFileSync(`.github/workflows/${file}`, "utf8")),
  ]);

const triggersOn = (triggers, event) =>
  typeof triggers === "string"
    ? triggers === event
    : Array.isArray(triggers)
      ? triggers.includes(event)
      : Object.hasOwn(triggers ?? {}, event);

const PR_ONLY_CANCEL = "${{ github.event_name == 'pull_request' }}";

const leadingParenGroup = (text) => {
  if (!text.startsWith("(")) return "";
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    depth += text[index] === "(" ? 1 : text[index] === ")" ? -1 : 0;
    if (depth === 0) return text.slice(0, index + 1);
  }
  return "";
};

const isolatesPushes = (group) => {
  const head = String(group).match(
    /^[\w-]*\$\{\{ github\.event_name == 'pull_request' && /,
  );
  if (!head) return false;
  let rest = String(group).slice(head[0].length);
  const condition = leadingParenGroup(rest);
  if (condition && rest.startsWith(`${condition} && `))
    rest = rest.slice(condition.length + 4);
  return rest === "github.ref || github.run_id }}";
};

const pushConcurrencyProblems = (workflow) => {
  if (!triggersOn(workflow.on, "push")) return [];
  const settings = [
    ["workflow", workflow.concurrency],
    ...Object.entries(workflow.jobs ?? {}).map(([name, job]) => [
      `job ${name}`,
      job.concurrency,
    ]),
  ].filter(([, concurrency]) => concurrency !== undefined);
  return settings.flatMap(([where, concurrency]) => {
    const { group, "cancel-in-progress": cancel } =
      typeof concurrency === "string" ? { group: concurrency } : concurrency;
    return [
      ...(isolatesPushes(group)
        ? []
        : [
            `${where}: use the PR ref for pull requests and "|| github.run_id }}" for everything else`,
          ]),
      ...(cancel === PR_ONLY_CANCEL
        ? []
        : [`${where}: cancel only superseded pull request runs`]),
    ];
  });
};

test("a push to main gets its own concurrency group, so a later push never cancels or replaces it", () => {
  for (const [file, workflow] of workflows()) {
    assert.deepEqual(pushConcurrencyProblems(workflow), [], file);
  }
});

test("the push concurrency check rejects groups that let pushes share a group", () => {
  const workflow = (on, group) => ({
    on,
    concurrency: { group, "cancel-in-progress": PR_ONLY_CANCEL },
    jobs: {},
  });
  const shared = [
    [["push", "pull_request"], "swift-ios-${{ github.ref }}"],
    [
      { push: {} },
      "ci-${{ github.event_name == 'pull_request' && github.ref || github.ref || github.run_id }}",
    ],
    [
      { push: {} },
      "ci-${{ github.event_name == 'pull_request' && github.sha || github.run_id }}",
    ],
    [{ push: {} }, "ci-${{ github.ref || github.run_id }}"],
    [
      { push: {} },
      "ci-${{ github.event_name == 'pull_request' && (false) || github.ref || (true) && github.ref || github.run_id }}",
    ],
    [
      { push: {} },
      "ci-${{ github.event_name == 'pull_request' && (github.ref) || (true) && github.ref || github.run_id }}",
    ],
  ];
  for (const [on, group] of shared) {
    assert.notDeepEqual(
      pushConcurrencyProblems(workflow(on, group)),
      [],
      group,
    );
  }
  assert.notDeepEqual(
    pushConcurrencyProblems({
      on: "push",
      concurrency: "ci-${{ github.ref }}",
      jobs: {},
    }),
    [],
  );
  assert.notDeepEqual(
    pushConcurrencyProblems({
      on: { push: {} },
      jobs: {
        check: {
          concurrency: { group: "ci-main", "cancel-in-progress": true },
        },
      },
    }),
    [],
  );
  assert.deepEqual(
    pushConcurrencyProblems(
      workflow(
        { push: {} },
        "android-${{ github.event_name == 'pull_request' && (github.event.action != 'labeled' || contains(fromJSON('[\"android-soak\"]'), github.event.label.name)) && github.ref || github.run_id }}",
      ),
    ),
    [],
  );
});

test("every job sets timeout-minutes, so a hang fails instead of running for six hours", () => {
  for (const [file, workflow] of workflows()) {
    const jobs = Object.entries(workflow.jobs ?? {});
    assert.ok(jobs.length > 0, `${file}: no jobs found`);
    for (const [name, job] of jobs) {
      if (job.uses) continue;
      assert.ok(
        Object.hasOwn(job, "timeout-minutes"),
        `${file}: job ${name} needs timeout-minutes`,
      );
    }
  }
});

test("iOS journeys wait for review readiness and keep forks off the Mac", () => {
  const { on, jobs } = parse(
    readFileSync(".github/workflows/e2e-ios.yml", "utf8"),
  );
  const runs = (event_name, action, draft, owner = "local") => {
    if (
      event_name === "pull_request" &&
      !on.pull_request.types.includes(action)
    )
      return false;
    if (!(event_name in on)) return false;
    const github = {
      event_name,
      repository: "local/shelvr",
      event: {
        action,
        pull_request: {
          draft,
          head: { repo: { full_name: owner + "/shelvr" } },
        },
      },
    };
    return runInNewContext(jobs.journeys.if, { github });
  };
  for (const action of [
    "opened",
    "synchronize",
    "reopened",
    "ready_for_review",
  ]) {
    assert.equal(runs("pull_request", action, false), true, action);
    assert.equal(runs("pull_request", action, false, "fork"), false, action);
    assert.equal(runs("pull_request", action, true), false, action);
  }
  assert.ok(on.pull_request.types.includes("converted_to_draft"));
  assert.equal(runs("pull_request", "converted_to_draft", true), false);
  assert.equal(runs("push"), true);
  assert.equal(runs("workflow_dispatch"), true);
});

const includesPath = (paths, path) =>
  paths.reduce((match, pattern) => {
    const excluded = pattern.startsWith("!");
    if (!matchesGlob(path, excluded ? pattern.slice(1) : pattern)) return match;
    return !excluded;
  }, false);

test("UI test and release script pushes keep the journeys Mac without the Swift Macs", () => {
  const swift = parse(readFileSync(".github/workflows/swift-ios.yml", "utf8"));
  const journeys = parse(readFileSync(".github/workflows/e2e-ios.yml", "utf8"));
  for (const path of [
    "apps/ios/ShelvrUITests/Journey.swift",
    "apps/ios/ShelvrUITests/Support/Wait.swift",
    "apps/ios/ci_scripts/ci_post_clone.sh",
    "apps/ios/Config/release.sh",
  ]) {
    assert.equal(includesPath(swift.on.push.paths, path), false, path);
    assert.ok(includesPath(journeys.on.push.paths, path), path);
    assert.ok(includesPath(journeys.on.pull_request.paths, path), path);
  }
  for (const path of [
    "apps/ios/Shelvr/App.swift",
    "apps/ios/Config/prepare-billing.sh",
    "apps/ios/ShelvrKit/Tests/Test.swift",
  ]) {
    assert.ok(includesPath(swift.on.push.paths, path), path);
  }
});

test("iOS journeys skip backend test files the runner leaves out", () => {
  const { on } = parse(readFileSync(".github/workflows/e2e-ios.yml", "utf8"));
  const tests = [
    "apps/backend/convex/places.test.ts",
    "apps/backend/convex/model/catalog.property.test.ts",
  ];
  for (const { paths } of [on.pull_request, on.push]) {
    const included = (path) => includesPath(paths, path);
    assert.equal(tests.some(included), false);
    for (const input of [
      "apps/backend/convex/places.ts",
      "apps/backend/convex/model/catalog.ts",
      "apps/backend/convex/placeImports.test.helpers.ts",
      "apps/ios/ShelvrUITests/Journey.swift",
      "locales/en.json",
      "tools/e2e-ios.mjs",
      "pnpm-lock.yaml",
    ]) {
      assert.ok([...tests, input].some(included), input);
    }
  }
});
