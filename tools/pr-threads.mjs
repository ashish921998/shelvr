import { spawnSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import { isMainModule } from "./main-module.mjs";

const query = `query($owner: String!, $repo: String!, $number: Int!, $endCursor: String) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) {
      number headRefOid baseRefName state isDraft reviewDecision
      reviewThreads(first: 100, after: $endCursor) {
        totalCount
        pageInfo { hasNextPage endCursor }
        nodes { id path line isResolved isOutdated }
      }
    }
  }
}`;

const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

function fetchPages(number) {
  const args = ["api", "graphql", "--paginate", "--slurp"];
  for (const field of ["owner={owner}", "repo={repo}", `number=${number}`])
    args.push("-F", field);
  args.push("-f", `query=${query}`);
  const { stdout, status, error } = spawnSync("gh", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    timeout: 45_000,
    maxBuffer: MAX_RESPONSE_BYTES,
  });
  if (error?.code === "ENOBUFS")
    throw new Error("GitHub review data exceeds the 8 MiB limit");
  if (error) throw error;
  if (status !== 0) throw new Error("gh api graphql failed");
  try {
    return JSON.parse(stdout);
  } catch {
    throw new Error("Invalid JSON from GitHub");
  }
}

const isText = (value) => typeof value === "string" && value.trim().length > 0;

function decodePage(response, number, more) {
  const pr = response?.data?.repository?.pullRequest;
  if (
    pr?.number !== number ||
    (response.errors !== undefined &&
      (!Array.isArray(response.errors) || response.errors.length > 0))
  )
    throw new Error("Could not read the requested pull request");
  const { headRefOid, baseRefName, state, isDraft, reviewDecision } = pr;
  if (
    !isText(headRefOid) ||
    !/^[0-9a-f]{40}$/i.test(headRefOid) ||
    !isText(baseRefName) ||
    !isText(state) ||
    typeof isDraft !== "boolean" ||
    (reviewDecision !== null && !isText(reviewDecision))
  )
    throw new Error("Invalid pull request metadata");

  const { nodes, totalCount, pageInfo } = pr.reviewThreads ?? {};
  if (
    !Array.isArray(nodes) ||
    !Number.isSafeInteger(totalCount) ||
    totalCount < 0 ||
    pageInfo?.hasNextPage !== more
  )
    throw new Error("Incomplete review thread list");
  return {
    summary: {
      number,
      headRefOid,
      baseRefName,
      state,
      isDraft,
      reviewDecision,
      totalThreads: totalCount,
    },
    nodes,
  };
}

function decodeThread(thread) {
  const { id, path, line, isResolved, isOutdated } = thread ?? {};
  if (
    !isText(id) ||
    !isText(path) ||
    (line !== null && (!Number.isSafeInteger(line) || line < 1)) ||
    typeof isResolved !== "boolean" ||
    typeof isOutdated !== "boolean"
  )
    throw new Error("Invalid review thread");
  return { id, path, line, isResolved, isOutdated };
}

export function summarizeThreads(number, pages) {
  if (!Array.isArray(pages) || !pages.length)
    throw new Error("No review data returned");
  const ids = new Set();
  const unresolved = [];
  let summary;
  for (const [i, page] of pages.entries()) {
    const current = decodePage(page, number, i + 1 < pages.length);
    if (summary && !isDeepStrictEqual(summary, current.summary))
      throw new Error("Pull request changed during pagination. Read it again.");
    summary = current.summary;
    for (const thread of current.nodes) {
      const { isResolved, ...location } = decodeThread(thread);
      if (ids.has(location.id)) throw new Error("Duplicate review thread");
      ids.add(location.id);
      if (!isResolved) unresolved.push(location);
    }
  }
  if (ids.size !== summary.totalThreads)
    throw new Error("Incomplete review thread list");
  return { ...summary, unresolved };
}

function main(args) {
  const [arg] = args;
  const number = Number(arg);
  if (args.length !== 1 || !/^[1-9]\d*$/.test(arg) || number > 2_147_483_647)
    throw new Error("Usage: node tools/pr-threads.mjs <PR number>");
  const pages = fetchPages(number);
  console.log(JSON.stringify(summarizeThreads(number, pages)));
}

if (isMainModule(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
