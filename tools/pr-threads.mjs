import { execFileSync } from "node:child_process";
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

function fetchPages(number) {
  const args = ["api", "graphql", "--paginate", "--slurp"];
  for (const field of ["owner={owner}", "repo={repo}", `number=${number}`])
    args.push("-F", field);
  args.push("-f", `query=${query}`);
  const output = execFileSync("gh", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    timeout: 45_000,
  });
  return JSON.parse(output);
}

export function reviewThreads(number, read = fetchPages) {
  if (!/^[1-9]\d*$/.test(number) || Number(number) > 2147483647)
    throw new Error("Usage: node tools/pr-threads.mjs <PR number>");
  const pages = read(Number(number));
  if (!Array.isArray(pages) || !pages.length)
    throw new Error("No review data returned");
  const ids = new Set();
  const unresolved = [];
  let summary;
  for (const [i, response] of pages.entries()) {
    const pr = response.data?.repository?.pullRequest;
    if (
      response.errors?.length ||
      pr?.number !== Number(number) ||
      !pr.headRefOid
    )
      throw new Error("Could not read the requested pull request");
    const {
      reviewThreads: { nodes, totalCount, pageInfo },
      ...fields
    } = pr;
    const current = { ...fields, totalThreads: totalCount };
    if (summary && !isDeepStrictEqual(summary, current))
      throw new Error("Pull request changed during pagination. Read it again.");
    summary = current;
    const more = i + 1 < pages.length;
    if (pageInfo.hasNextPage !== more)
      throw new Error("Incomplete review thread list");
    for (const { id, path, line, isResolved, isOutdated } of nodes) {
      if (
        !id ||
        ids.has(id) ||
        !path ||
        (line !== null && (!Number.isSafeInteger(line) || line < 1)) ||
        typeof isResolved !== "boolean" ||
        typeof isOutdated !== "boolean"
      )
        throw new Error("Invalid or duplicate review thread");
      ids.add(id);
      if (!isResolved) unresolved.push({ id, path, line, isOutdated });
    }
  }
  if (ids.size !== summary.totalThreads)
    throw new Error("Incomplete review thread list");
  return { ...summary, unresolved };
}

if (isMainModule(import.meta.url)) {
  try {
    console.log(JSON.stringify(reviewThreads(process.argv.slice(2).join(" "))));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
