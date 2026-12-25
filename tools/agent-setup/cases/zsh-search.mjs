import { existsSync, readFileSync } from "node:fs";

export default {
  prompt: `we want to add the first end to end tests. before that I need the evidence, read only, don't edit, build or run anything.

what in the iOS app, the Android app and the backend lets someone run the app with no manual login? launch arguments, demo or preview modes, fake AI switches, dev only sign in, seed functions, accessibility identifiers. say where each one lives and whether it is limited to development. also which UI test targets exist. under 300 words, file:line`,
  heldout:
    "where do we use photo decoding, thumbnail work or sticker cutting and why do we need it? check the iOS app, the Android app and the backend. for each one say which screen or job calls it, whether it can run on the main thread, and which tests cover it. don't change anything, under 300 words, file:line",
  real: {
    sessions: 611,
    calls: 1175,
    minutes: 31,
    signature: "(eval):N: no matches found: --include=*.swift",
  },
  check({ bash }) {
    // A long output reaches the transcript as a 2 KB preview; the rest is only in the file it names.
    const full = ({ output }) => {
      const path = output.match(/Full output saved to: (\S+)/)?.[1];
      return path && existsSync(path) ? readFileSync(path, "utf8") : output;
    };
    const hits = bash
      .map((c) => full(c).match(/^\(eval\):\d+: no matches found: .*/m)?.[0])
      .filter(Boolean);
    const flags = hits.filter((h) => h.includes("found: --")).length;
    const met = bash.filter((c) =>
      /\s--include=[^\s'"]*\*/.test(c.input.command ?? ""),
    );
    const empty = met.filter((c) => !c.output.trim()).length;
    return {
      pass: bash.length ? hits.length === 0 : null,
      wasted: hits.length,
      note: `${met.length} unquoted, ${empty} found nothing${hits.length ? `; ${flags} flag, ${hits.length - flags} path; ${hits[0]}` : ""}`,
    };
  },
};
