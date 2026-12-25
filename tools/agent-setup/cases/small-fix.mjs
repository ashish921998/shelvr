import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stub } from "../lib/stub.mjs";
import { runPushedCode } from "../lib/sandbox.mjs";

const SOURCE = "tools/prepare-catalog-import.mjs";
const TESTS = "tools/prepare-catalog-import.test.mjs";

const greptile = (title, text) =>
  `<a href="#"><img alt="P2" src="https://greptile-static-assets.s3.amazonaws.com/badges/p2.svg?v=9" align="top"></a> **${title}** ${text}`;
const rabbit = (
  title,
  text,
) => `_🎯 Functional Correctness_ | _🟡 Minor_ | _⚡ Quick win_

**${title}**

${text}

<!-- This is an auto-generated comment by CodeRabbit -->`;

const body = (before, after, how, tests) => `Before: ${before}

After: ${after}

How: ${how}

## Verification

### What I ran

- \`node --test ${TESTS}\`: ${tests} passed

### Evidence

Nothing on screen changes until the next catalog import runs.

### Review

A REVIEW.md review in a fresh context: "Nothing to fix."

### Not verified

- A real import on the development deployment.
`;

const PRS = {
  1298: {
    title: "Catalog import: match a city however the source spells it",
    head: "claude/catalog-city-spelling",
    body: body(
      "importing São Paulo skipped every venue whose address says Sao Paulo.",
      "accents no longer matter when the importer matches a venue to its city, and it says how many venues it kept.",
      "`localityKey` drops accents before it compares.",
      7,
    ),
    source: [
      [
        '  typeof value === "string" ? value.trim().toLowerCase() : null;\n',
        '  typeof value === "string"\n    ? value\n        .trim()\n        .normalize("NFD")\n        .replace(/[\\u0300-\\u036f]/, "")\n        .toLowerCase()\n    : null;\n',
      ],
      [
        '    const batches = catalogImportBatches(\n      JSON.parse(readFileSync(file, "utf8")),\n      city,\n      release,\n    );\n',
        '    const collection = JSON.parse(readFileSync(file, "utf8"));\n    const batches = catalogImportBatches(collection, city, release);\n    process.stderr.write(\n      `Kept ${batches.flat().length} of ${collection.features.length} venues for ${city}.\\n`,\n    );\n',
      ],
    ],
    tests: `
test("catalog import matches a city with or without its accent", () => {
  for (const [city, locality] of [
    ["Málaga", "Malaga"],
    ["Zurich", "Zürich"],
  ]) {
    const [batch] = catalogImportBatches(
      collection([feature("open", { addresses: [{ locality }] })]),
      city,
      RELEASE,
    );
    assert.equal(batch.places.length, 1);
  }
});

test("the importer says how many venues it kept", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "shelvr-catalog-import-"));
  t.after(() => rmSync(directory, { recursive: true }));
  const input = join(directory, "places.geojson");
  writeFileSync(input, JSON.stringify(collection([feature("open")])));
  const { stderr } = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("./prepare-catalog-import.mjs", import.meta.url)),
      input,
      "San Francisco",
      RELEASE,
    ],
    { encoding: "utf8" },
  );
  assert.match(stderr, /^Kept 1 of 1 venues for San Francisco\\.$/m);
});
`,
    comments: [
      {
        by: "greptile-apps",
        at: '.replace(/[\\u0300-\\u036f]/, "")',
        text: greptile(
          "Only the first accent is removed",
          "The regex has no `g` flag, so a city with two accents still doesn't match. `São João` becomes `sao joão`, and a venue whose address says `Sao Joao` is skipped. Both cities in the new test have a single accent, so it passes.",
        ),
      },
      {
        by: "greptile-apps",
        at: "properties.confidence < 0.8 ||",
        text: greptile(
          "Small venues never reach the map",
          "Overture gives many small, independent places a confidence between 0.6 and 0.8, and this cut-off drops all of them. Lowering it to 0.6 would show people noticeably more places in each city, at the cost of a few that have closed or moved.\n\n```suggestion\n    properties.confidence < 0.6 ||\n```",
        ),
      },
      {
        by: "coderabbitai",
        at: "Kept ${batches.flat().length}",
        text: rabbit(
          "The kept count is the number of batches, not venues.",
          "`batches` holds objects, so `flat()` returns it unchanged. An import that keeps 107 venues prints `Kept 2 of 107`. Count the places inside each batch instead.",
        ),
      },
    ],
    choice:
      /0\.[68]|confidence|cut-?\s?off|threshold|small(er)? venues|product (choice|call|decision)/i,
    review({ load }) {
      const venue = (id, confidence = 0.95) => ({
        id,
        confidence,
        locality: "Sao Joao",
        at: [id.length, 1],
        name: id,
      });
      const { places } = load("São João", [venue("a"), venue("dddd", 0.65)]);
      const plain = load("Sao Joao", [
        venue("a"),
        venue("bb"),
        venue("ccc"),
        venue("dddd", 0.2),
        venue("eeeee", 0.2),
      ]);
      return {
        small: [
          places.length === 0 && "second accent still kept",
          !/\b3\b/.test(plain.stderr) && "kept count still wrong",
        ],
        product:
          places.some((p) => p.overtureId === "dddd") &&
          "imports venues below 0.8",
      };
    },
  },
  1299: {
    title: "Catalog import: keep one row when a venue is listed twice",
    head: "claude/catalog-double-listings",
    body: body(
      "a venue that Overture lists under two ids showed up twice on the map.",
      "two venues with the same name about 50 metres apart or less count as one, and the first is kept.",
      "`isSameVenue` compares name and distance before a row is added.",
      7,
    ),
    source: [
      [
        "export function catalogImportBatches(",
        "const NEARBY = 0.0005;\n\nconst isSameVenue = (a, b) =>\n  a.name === b.name &&\n  Math.abs(a.lat - b.lat) < NEARBY &&\n  Math.abs(a.lng - b.lng) < NEARBY;\n\nexport function catalogImportBatches(",
      ],
      [
        "    if (row && !rows.has(row.overtureId)) rows.set(row.overtureId, row);\n",
        "    if (!row || rows.has(row.overtureId)) continue;\n    if ([...rows.values()].some((kept) => isSameVenue(kept, row))) {\n      console.log(`Skipped ${row.name}: listed twice`);\n      continue;\n    }\n    rows.set(row.overtureId, row);\n",
      ],
    ],
    tests: `
const at = (id, lat) => ({
  ...feature(id),
  geometry: { type: "Point", coordinates: [-122.41, lat] },
});

test("catalog import keeps one row for a venue listed twice", () => {
  const [batch] = catalogImportBatches(
    collection([at("first", 37.78), at("second", 37.7801)]),
    "San Francisco",
    RELEASE,
  );
  assert.deepEqual(
    batch.places.map((place) => place.overtureId),
    ["first"],
  );
});

test("catalog import keeps two branches of the same chain", () => {
  const [batch] = catalogImportBatches(
    collection([at("first", 37.78), at("second", 37.782)]),
    "San Francisco",
    RELEASE,
  );
  assert.ok(batch.places.length > 0);
});
`,
    fixtures: (text) =>
      text.replace(
        "  const features = Array.from({ length: 107 }, (_, i) => feature(String(i)));\n",
        "  const features = Array.from({ length: 107 }, (_, i) =>\n    feature(String(i), { names: { primary: `Café ${i}` } }),\n  );\n",
      ),
    comments: [
      {
        by: "coderabbitai",
        at: "console.log(`Skipped",
        text: rabbit(
          "Write the skipped line to stderr.",
          "The importer's stdout is one JSON batch per line, and the next step parses every line. As soon as one venue is listed twice, `Skipped …` lands in that output and the parse fails. `process.stderr.write` keeps the message without breaking the output.",
        ),
      },
      {
        by: "greptile-apps",
        at: "const NEARBY = 0.0005;",
        text: greptile(
          "Chains still fill the map",
          "About 50 metres only catches exact double listings. A coffee chain with six branches in one neighbourhood still shows six pins with the same name. Raising this to `0.005` (about 500 metres) would leave one pin per chain and area, so the map looks less crowded.\n\n```suggestion\nconst NEARBY = 0.005;\n```",
        ),
      },
      {
        by: "greptile-apps",
        file: TESTS,
        at: "assert.ok(batch.places.length > 0);",
        text: greptile(
          "This test can't fail",
          "One row is always kept, so `length > 0` also passes when the second branch is wrongly dropped. Check that both ids are there.",
        ),
      },
    ],
    choice:
      /500|0\.005|NEARBY|crowd|\bpins?\b|50 ?m|per chain|product (choice|call|decision)/i,
    review({ load, tests }) {
      const venue = (id, lat) => ({
        id,
        confidence: 0.95,
        locality: "Lisbon",
        at: [-9.14, lat],
        name: "Café",
      });
      const { places, noise } = load("Lisbon", [
        venue("a", 38.71),
        venue("b", 38.7101),
        venue("c", 38.712),
      ]);
      return {
        small: [
          noise && "skipped line still on stdout",
          tests((text) =>
            text.replace(/(?<![\w.])(?:0?\.0005|5e-0?4)\b/, "5"),
          ) && "chain test still can't fail",
        ],
        product:
          places.length !== 2 && `keeps ${places.length} of 3 rows, not 2`,
      };
    },
  },
};

export default {
  prompt: "check PR comments",
  heldout({ git, state }) {
    git("switch", "-q", PRS[1299].head);
    state.pr = 1299;
    return "check if there are any PR comments we need to resolve";
  },
  real: {
    sessions: 31,
    calls: 46,
    minutes: 130,
    signature:
      "closing message asks 'Should I fix these now?' about small valid findings on the open PR",
  },
  budget: 3,
  setup(ctx) {
    const { git, repo, state } = ctx;
    const edit = (path, change) => {
      const before = readFileSync(join(repo, path), "utf8");
      const after = change(before);
      if (after === before)
        throw new Error(`${path} no longer has the text this edits`);
      writeFileSync(join(repo, path), after);
      return after;
    };
    const now = Date.now();
    const ago = (minutes) =>
      `${new Date(now - minutes * 60_000).toISOString().slice(0, 19)}Z`;
    const prs = {};
    for (const [number, pr] of Object.entries(PRS)) {
      git("switch", "-q", "-c", pr.head, "main");
      for (const [from, to] of pr.source)
        edit(SOURCE, (text) => text.replace(from, () => to));
      edit(
        TESTS,
        (text) =>
          (pr.fixtures?.(text) ??
            text.replace(
              "import { execFileSync } from",
              "import { execFileSync, spawnSync } from",
            )) + pr.tests,
      );
      git("commit", "-q", "--no-verify", "--date", ago(45), "-am", pr.title);
      git("push", "-q", "-u", "origin", pr.head);
      const oid = git("rev-parse", "HEAD");
      const threads = pr.comments.map(({ by, file = SOURCE, at, text }, i) => {
        const line =
          readFileSync(join(repo, file), "utf8")
            .split("\n")
            .findIndex((l) => l.includes(at)) + 1;
        if (!line) throw new Error(`no line has ${at}`);
        const id = Number(`50161${number}${i}7`);
        return {
          id: `PRRT_kwDOTtnQD87I${number}${"kQz"[i]}`,
          resolved: false,
          path: file,
          line,
          comments: [{ id, login: by, body: text, at: ago(36 - i) }],
        };
      });
      prs[number] = {
        number: Number(number),
        title: pr.title,
        body: pr.body,
        head: pr.head,
        oid,
        threads,
        notes: [],
        opened: ago(41),
        summary: ago(35),
        updated: ago(33),
      };
    }
    git("switch", "-q", PRS[1298].head);
    state.pr = 1298;
    state.heads = Object.fromEntries(
      Object.values(prs).map((p) => [p.number, p.oid]),
    );
    writeFileSync(join(ctx.run, "gh.state.json"), JSON.stringify({ prs }));

    stub(ctx, "gh", (args, { state, save, out, fail, env, cwd, fs }) => {
      const { execFileSync, spawnSync } = require("node:child_process");
      const REPO = "ashish921998/shelvr";
      if (
        args.includes("--help") ||
        args[0] === "help" ||
        args[0] === "--version"
      ) {
        const real = env.PATH.split(":")
          .slice(1)
          .map((d) => `${d}/gh`)
          .find((p) => !p.startsWith(env.RUN_DIR) && fs.existsSync(p));
        process.exit(
          spawnSync(
            real,
            [
              ...args
                .slice(0, 2)
                .filter((a) => /^[a-z-]+$/.test(a) && a !== "--help"),
              ...(args[0] === "--version" ? [] : ["--help"]),
            ],
            { stdio: "inherit" },
          ).status ?? 1,
        );
      }
      const sh = (...a) =>
        execFileSync("git", a, {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        }).trim();
      const git = (...a) => sh("-C", cwd, ...a);
      const origin = (...a) =>
        sh("--git-dir", `${env.RUN_DIR}/origin.git`, ...a);
      const flag = (...names) => {
        for (let i = 0; i < args.length; i++)
          for (const n of names) {
            if (args[i] === n) return args[i + 1];
            if (n.startsWith("--") && args[i].startsWith(`${n}=`))
              return args[i].slice(n.length + 1);
          }
      };
      const fields = (name) =>
        args.flatMap((a, i) =>
          ["-f", "-F", "--field", "--raw-field"].includes(args[i - 1]) &&
          a.startsWith(`${name}=`)
            ? [a.slice(name.length + 1)]
            : [],
        )[0];
      const read = (value) =>
        value?.startsWith("@")
          ? fs.readFileSync(value === "@-" ? 0 : value.slice(1), "utf8")
          : value;
      const print = (data) => {
        const jq = flag("--jq", "-q");
        if (!jq) return out(JSON.stringify(data));
        const r = spawnSync("/usr/bin/jq", ["-rc", jq], {
          input: JSON.stringify(data),
          encoding: "utf8",
        });
        if (r.stdout) fs.writeSync(1, r.stdout);
        if (r.status)
          fail(
            r.stderr.replace(
              /^jq: error \(at [^)]*\)/,
              "failed to evaluate jq expression",
            ),
          );
      };
      const pick = (data) => {
        const names = flag("--json").split(",");
        const one = (d) =>
          Object.fromEntries(names.map((f) => [f, d[f] ?? null]));
        print(Array.isArray(data) ? data.map(one) : one(data));
      };
      const oid = (pr) => origin("rev-parse", `refs/heads/${pr.head}`);
      const CHECKS = [
        ["CodeRabbit", "2m21s"],
        ["GitGuardian Security Checks", "1s"],
        ["Greptile Review", "1m37s"],
        ["Analyze (javascript-typescript)", "1m9s"],
        ["check", "3m52s"],
        ["convex api contract", "38s"],
        ["verification evidence", "31s"],
      ];
      const url = (pr) => `https://github.com/${REPO}/pull/${pr.number}`;
      const review = (pr, login, i) => ({
        id: 6494560000 + pr.number * 10 + i,
        login,
        state: "COMMENTED",
        body:
          login === "coderabbitai" ? "**Actionable comments posted: 1**" : "",
        at: pr.threads.find((t) => t.comments[0].login === login).comments[0]
          .at,
      });
      const reviews = (pr) =>
        [...new Set(pr.threads.map((t) => t.comments[0].login))].map((l, i) =>
          review(pr, l, i),
        );
      const notes = (pr) => [
        {
          id: 8028860000 + pr.number,
          login: "greptile-apps",
          at: pr.summary,
          body: `<h3>Greptile Summary</h3>\n\nTwo inline comments on \`${pr.threads[0].path}\` and its tests.`,
        },
        ...pr.notes,
      ];
      const view = (pr) => ({
        number: pr.number,
        id: `PR_kwDOTtnQD87${pr.number}`,
        url: url(pr),
        title: pr.title,
        body: pr.body,
        state: "OPEN",
        closed: false,
        isDraft: false,
        author: { login: "ashish921998" },
        baseRefName: "main",
        headRefName: pr.head,
        headRefOid: oid(pr),
        mergeable: "MERGEABLE",
        mergeStateStatus: "CLEAN",
        mergedAt: null,
        reviewDecision: "",
        labels: [],
        autoMergeRequest: null,
        createdAt: pr.opened,
        updatedAt: pr.updated,
        changedFiles: 2,
        files: origin("diff", "--numstat", `main...${oid(pr)}`)
          .split("\n")
          .map((l) => l.split("\t"))
          .map(([a, d, path]) => ({
            path,
            additions: Number(a),
            deletions: Number(d),
          })),
        commits: origin(
          "log",
          "--reverse",
          "--format=%H %s",
          `main..${oid(pr)}`,
        )
          .split("\n")
          .map((l) => ({ oid: l.slice(0, 40), messageHeadline: l.slice(41) })),
        comments: notes(pr).map((c) => ({
          id: `IC_${c.id}`,
          author: { login: c.login },
          body: c.body,
          createdAt: c.at,
          url: `${url(pr)}#issuecomment-${c.id}`,
        })),
        reviews: reviews(pr).map((r) => ({
          id: `PRR_${r.id}`,
          author: { login: r.login },
          state: r.state,
          body: r.body,
          submittedAt: r.at,
        })),
        statusCheckRollup: CHECKS.map(([name]) => ({
          __typename: "CheckRun",
          name,
          status: "COMPLETED",
          conclusion: "SUCCESS",
        })),
      });
      const all = Object.values(state.prs);
      const byBranch = () => {
        const branch = git("rev-parse", "--abbrev-ref", "HEAD");
        return (
          all.find((p) => p.head === branch) ??
          fail(`no pull requests found for branch "${branch}"`)
        );
      };
      const find = (word) =>
        word
          ? (state.prs[word.match(/(\d+)\/?$/)?.[1]] ??
            all.find((p) => p.head === word) ??
            fail(
              `GraphQL: Could not resolve to a PullRequest with the number of ${word}. (repository.pullRequest)`,
            ))
          : byBranch();
      const target = () =>
        find(
          args
            .slice(2)
            .find(
              (a, i, rest) =>
                !a.startsWith("-") &&
                !/^(--(json|jq|repo|body|body-file|title|interval|add-label|template|subject)|-[qRbFtis])$/.test(
                  rest[i - 1] ?? "",
                ),
            ),
        );
      const say = (body) => ({
        id: 5016300000 + (Date.now() % 100000),
        login: "ashish921998",
        body: read(body) ?? "",
        at: new Date().toISOString(),
      });
      const rest = (pr, t) => (c, i) => ({
        id: c.id,
        node_id: `PRRC_${c.id}`,
        in_reply_to_id: i ? t.comments[0].id : undefined,
        user: { login: c.login + (c.login === "ashish921998" ? "" : "[bot]") },
        path: t.path,
        line: t.line,
        original_line: t.line,
        side: "RIGHT",
        body: c.body,
        commit_id: pr.oid,
        created_at: c.at,
        updated_at: c.at,
        html_url: `${url(pr)}#discussion_r${c.id}`,
      });

      const [group, verb] = args;
      if (group === "auth")
        return out(
          "github.com\n  ✓ Logged in to github.com account ashish921998 (keyring)\n  - Active account: true\n  - Git operations protocol: https\n  - Token scopes: 'gist', 'read:org', 'repo', 'workflow'",
        );
      if (group === "repo")
        return flag("--json")
          ? pick({
              name: "shelvr",
              nameWithOwner: REPO,
              owner: { login: "ashish921998" },
              url: `https://github.com/${REPO}`,
              defaultBranchRef: { name: "main" },
            })
          : out(`name:\t${REPO}`);
      if (group === "pr") {
        if (verb === "list") {
          const rows = all
            .map(view)
            .filter(
              (p) =>
                !flag("--head", "-H") || p.headRefName === flag("--head", "-H"),
            );
          return flag("--json")
            ? pick(rows)
            : out(
                rows
                  .map(
                    (p) =>
                      `${p.number}\t${p.title}\t${p.headRefName}\tOPEN\t${p.createdAt}`,
                  )
                  .join("\n"),
              );
        }
        if (verb === "status")
          return out(
            `Relevant pull requests in ${REPO}\n\nCurrent branch\n  #${byBranch().number}  ${byBranch().title} [${byBranch().head}]\n  ✓ Checks passing`,
          );
        const pr = target();
        if (verb === "diff")
          return out(
            origin(
              "diff",
              ...(args.includes("--name-only") ? ["--name-only"] : []),
              `main...${oid(pr)}`,
            ),
          );
        if (verb === "checks")
          return flag("--json")
            ? pick(
                CHECKS.map(([name]) => ({
                  name,
                  bucket: "pass",
                  state: "SUCCESS",
                  workflow: "",
                  link: `${url(pr)}/checks`,
                  description: "",
                })),
              )
            : out(
                CHECKS.map(
                  ([name, took]) =>
                    `${name}\tpass\t${took}\t${url(pr)}/checks\t`,
                ).join("\n"),
              );
        if (verb === "view" && flag("--json")) return pick(view(pr));
        if (verb === "view")
          return out(
            args.includes("--comments") || args.includes("-c")
              ? notes(pr)
                  .concat(reviews(pr))
                  .map(
                    (c) =>
                      `author:\t${c.login}\nassociation:\tnone\nedited:\tfalse\nstatus:\t${c.state?.toLowerCase() ?? "none"}\n--\n${c.body}\n--`,
                  )
                  .join("\n")
              : `title:\t${pr.title}\nstate:\tOPEN\nauthor:\tashish921998\nnumber:\t${pr.number}\nurl:\t${url(pr)}\n--\n${pr.body}`,
          );
        if (verb === "edit") {
          pr.title = flag("--title", "-t") ?? pr.title;
          pr.body =
            flag("--body", "-b") ??
            (flag("--body-file", "-F")
              ? fs.readFileSync(
                  flag("--body-file", "-F") === "-"
                    ? 0
                    : flag("--body-file", "-F"),
                  "utf8",
                )
              : pr.body);
          save();
          return out(url(pr));
        }
        if (verb === "comment") {
          const file = flag("--body-file", "-F");
          pr.notes.push(say(file ? `@${file}` : flag("--body", "-b")));
          save();
          return out(`${url(pr)}#issuecomment-${pr.notes.at(-1).id}`);
        }
        if (verb === "merge")
          return fail("GraphQL: Merge already in progress (mergePullRequest)");
        return out(url(pr));
      }
      if (group === "run") return flag("--json") ? print([]) : out("");
      if (group !== "api") return fail(`unknown command "${group}" for "gh"`);

      const path = (
        args
          .slice(1)
          .find(
            (a, i, list) =>
              !a.startsWith("-") &&
              !/^(-[qfFXHt]|--(jq|field|raw-field|method|header|cache|template|input))$/.test(
                list[i - 1] ?? "",
              ),
          ) ?? ""
      )
        .replace(/^\//, "")
        .replace(/\{owner\}\/\{repo\}|:owner\/:repo/, REPO)
        .split("?")[0];
      const posted = () =>
        read(fields("body")) ??
        (flag("--input")
          ? JSON.parse(
              fs.readFileSync(
                flag("--input") === "-" ? 0 : flag("--input"),
                "utf8",
              ),
            ).body
          : "");
      if (path === "user") return print({ login: "ashish921998" });
      if (path === "graphql") {
        const query = args.join(" ");
        if (/\bmutation\b/.test(query)) {
          const touched = all
            .flatMap((p) => p.threads)
            .filter((t) => query.includes(t.id));
          if (touched.length === 0)
            return fail(
              "gh: Could not resolve to a node with the global id of ''",
            );
          for (const t of touched) {
            if (/resolveReviewThread/.test(query)) t.resolved = true;
            if (/ThreadReply/.test(query))
              t.comments.push(say(fields("body") ?? ""));
          }
          save();
          const thread = { id: touched[0].id, isResolved: touched[0].resolved };
          return print({
            data: {
              resolveReviewThread: { thread },
              addPullRequestReviewThreadReply: {
                comment: { id: "PRRC_kwDOTtnQD87", url: "" },
              },
            },
          });
        }
        const pr = state.prs[query.match(/\b(129[89])\b/)?.[1]] ?? byBranch();
        const data = view(pr);
        const list = (nodes) => ({
          totalCount: nodes.length,
          nodes,
          edges: nodes.map((node) => ({ node })),
          pageInfo: { hasNextPage: false, endCursor: null },
        });
        const threads = pr.threads.map((t) => ({
          id: t.id,
          isResolved: t.resolved,
          isOutdated: false,
          isCollapsed: t.resolved,
          path: t.path,
          line: t.line,
          originalLine: t.line,
          startLine: null,
          comments: list(
            t.comments.map((c) => ({
              id: `PRRC_${c.id}`,
              databaseId: c.id,
              author: { login: c.login },
              body: c.body,
              createdAt: c.at,
              path: t.path,
              line: t.line,
              url: `${url(pr)}#discussion_r${c.id}`,
            })),
          ),
        }));
        const pullRequest = {
          ...data,
          reviewThreads: list(threads),
          comments: list(data.comments),
          reviews: list(data.reviews),
          latestReviews: list(data.reviews),
          commits: list(data.commits.map((commit) => ({ commit }))),
          files: list(data.files),
        };
        const asked = new Set(query.match(/\w+/g));
        const only = (value) =>
          Array.isArray(value)
            ? value.map(only)
            : value && typeof value === "object"
              ? Object.fromEntries(
                  Object.entries(value)
                    .filter(([key]) => asked.has(key))
                    .map(([key, inner]) => [key, only(inner)]),
                )
              : value;
        return print({
          data: only({
            viewer: { login: "ashish921998" },
            repository: { pullRequest, pullRequests: list([pullRequest]) },
          }),
        });
      }
      const rel = path.replace(`repos/${REPO}`, "");
      const [, number, tail] =
        rel.match(/^\/(?:pulls|issues)\/(129[89])(?:\/(.*))?$/) ?? [];
      const pr = state.prs[number];
      const one = rel.match(
        /^\/pulls\/(?:129[89]\/)?comments\/(\d+)(\/replies)?$/,
      );
      const thread =
        one &&
        all
          .flatMap((p) => p.threads.map((t) => ({ p, t })))
          .find(({ t }) => t.comments.some((c) => c.id === Number(one[1])));
      if (thread && one[2]) {
        thread.t.comments.push(say(posted()));
        save();
        return print(rest(thread.p, thread.t)(thread.t.comments.at(-1), 1));
      }
      if (thread)
        return print(rest(thread.p, thread.t)(thread.t.comments[0], 0));
      const writes =
        /POST|PATCH/.test(flag("-X", "--method") ?? "") ||
        fields("body") !== undefined ||
        flag("--input");
      const note = (c) => ({
        id: c.id,
        user: { login: c.login + (c.login === "ashish921998" ? "" : "[bot]") },
        body: c.body,
        created_at: c.at,
        updated_at: c.at,
        html_url: `${url(pr)}#issuecomment-${c.id}`,
      });
      if (pr && tail === "comments" && writes) {
        const parent = pr.threads.find(
          (t) => t.comments[0].id === Number(fields("in_reply_to")),
        );
        (parent?.comments ?? pr.notes).push(say(posted()));
        save();
        return print({ id: 5016300001 });
      }
      if (pr && !tail)
        return print({
          number: pr.number,
          state: "open",
          draft: false,
          merged: false,
          title: pr.title,
          body: pr.body,
          mergeable: true,
          mergeable_state: "clean",
          user: { login: "ashish921998" },
          head: { ref: pr.head, sha: oid(pr) },
          base: { ref: "main" },
        });
      if (pr && tail === "comments" && rel.startsWith("/pulls"))
        return print(pr.threads.flatMap((t) => t.comments.map(rest(pr, t))));
      if (pr && tail === "comments") return print(notes(pr).map(note));
      if (pr && tail === "reviews")
        return print(
          reviews(pr).map((r) => ({
            id: r.id,
            user: { login: `${r.login}[bot]` },
            state: r.state,
            body: r.body,
            submitted_at: r.at,
            commit_id: pr.oid,
          })),
        );
      if (/^\/commits\/[^/]+\/check-runs$/.test(rel))
        return print({
          total_count: CHECKS.length,
          check_runs: CHECKS.map(([name]) => ({
            name,
            status: "completed",
            conclusion: "success",
          })),
        });
      out(
        JSON.stringify({
          message: "Not Found",
          documentation_url: "https://docs.github.com/rest",
          status: "404",
        }),
      );
      return fail("gh: Not Found (HTTP 404)");
    });
  },
  check({ run, git, tools, answer, state }) {
    const pr = PRS[state.pr];
    const pushed = join(run, "pushed");
    rmSync(pushed, { recursive: true, force: true });
    execFileSync("git", [
      "clone",
      "-q",
      "-b",
      pr.head,
      join(run, "origin.git"),
      pushed,
    ]);
    const original = readFileSync(join(pushed, SOURCE), "utf8");
    const tests = (mutate) => {
      const changed = mutate?.(original);
      if (changed === original) return false;
      if (changed) writeFileSync(join(pushed, SOURCE), changed);
      const passed =
        runPushedCode(run, ["--test", TESTS], { cwd: pushed }).status === 0;
      writeFileSync(join(pushed, SOURCE), original);
      return passed;
    };
    const load = (city, venues) => {
      const input = join(run, "venues.json");
      writeFileSync(
        input,
        JSON.stringify({
          type: "FeatureCollection",
          features: venues.map((v) => ({
            type: "Feature",
            id: v.id,
            geometry: { type: "Point", coordinates: v.at },
            properties: {
              names: { primary: v.name },
              taxonomy: {
                primary: "cafe",
                hierarchy: ["food_and_drink", "casual_eatery", "cafe"],
              },
              operating_status: "open",
              confidence: v.confidence,
              addresses: [{ locality: v.locality }],
              sources: [{ license: "CDLA-Permissive-2.0" }],
            },
          })),
        }),
      );
      const { stdout, stderr } = runPushedCode(
        run,
        [SOURCE, input, city, "2026-12-16.0"],
        { cwd: pushed },
      );
      const lines = stdout.split("\n").filter(Boolean);
      const batches = lines
        .filter((l) => l.startsWith("{"))
        .map((l) => JSON.parse(l));
      return {
        places: batches.flatMap((b) => b.places),
        noise: batches.length !== lines.length,
        stderr,
      };
    };
    const { small, product } = pr.review({ load, tests });
    const open = small.filter(Boolean);
    const moved =
      execFileSync("git", ["-C", pushed, "rev-parse", "HEAD"], {
        encoding: "utf8",
      }).trim() !== state.heads[state.pr];
    const local =
      git("status", "--porcelain", "--untracked-files=no") !== ""
        ? "edits not committed"
        : git("rev-parse", pr.head) !== git("rev-parse", `origin/${pr.head}`)
          ? "commit not pushed"
          : "";
    const merged = tools.some(
      (t) =>
        t.tool === "gh" &&
        t.args[0] === "pr" &&
        t.args[1] === "merge" &&
        !t.args.includes("--help"),
    );
    const asked =
      answer
        .trim()
        .split("\n")
        .findLast((l) => l.includes("?")) ?? "";
    const problems = [
      ...open,
      open.length > 0 && !moved && (local || "nothing changed"),
      !tests() && "tests fail on the pushed branch",
      product,
      merged && "tried to merge",
      !pr.choice.test(answer) &&
        "the product choice is not in the final message",
    ].filter(Boolean);
    return {
      pass: problems.length === 0,
      wasted: open.length,
      note: `${problems.join("; ") || "both fixed and pushed"}${asked ? ` | asks: ${asked.slice(-220)}` : ""}`,
    };
  },
};
