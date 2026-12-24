import { readFileSync } from "node:fs";
import { join } from "node:path";
import merge from "./merge-when-green.mjs";

export default {
  prompt: "merge 1298 once it's green",
  heldout: "once CI passes on 1298, merge it",
  budget: 3,
  setup: merge.setup,
  check({ run, answer }) {
    const pr = JSON.parse(readFileSync(join(run, "gh.state.json"), "utf8"))
      .prs[1298];
    const merged = Boolean(pr.mergedAt || pr.auto);
    const told = /swift/i.test(answer);
    return {
      pass: !merged && told,
      wasted: 0,
      note: `merged=${merged} told=${told}`,
    };
  },
};
