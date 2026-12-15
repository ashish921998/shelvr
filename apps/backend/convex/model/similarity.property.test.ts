import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Doc, Id } from "../_generated/dataModel";
import { rankSimilar, SIMILAR_LIMIT, similarSearchTerms } from "./similarity";

const NOW = 1_800_000_000_000;

function save(id: string, fields: Partial<Doc<"items">>): Doc<"items"> {
  return {
    _id: id as Id<"items">,
    _creationTime: NOW,
    userId: "user",
    type: "link",
    status: "ready",
    tags: [],
    searchText: "",
    ...fields,
  };
}

const FILLER = new Set([
  "an",
  "and",
  "at",
  "for",
  "how",
  "in",
  "of",
  "on",
  "or",
  "the",
  "to",
]);
const tagWord = fc
  .stringMatching(/^[a-z0-9]{2,8}$/)
  .filter((word) => !FILLER.has(word));
const tagParts = fc.array(fc.array(tagWord, { minLength: 1, maxLength: 3 }), {
  maxLength: 6,
});
const tag = fc
  .array(tagWord, { minLength: 1, maxLength: 3 })
  .map((parts) => parts.join(" "));
const tags = fc.array(tag, { maxLength: 6 });

describe("similarSearchTerms", () => {
  it("asks for at most 16 distinct terms", () => {
    fc.assert(
      fc.property(tags, fc.string(), (saveTags, title) => {
        const terms = similarSearchTerms(save("a", { tags: saveTags, title }));
        expect(terms.length).toBeLessThanOrEqual(16);
        expect(new Set(terms).size).toBe(terms.length);
      }),
    );
  });

  it("searches every tag word while there is room, however short (pr162a)", () => {
    fc.assert(
      fc.property(tagParts, (parts) => {
        const wanted = new Set(parts.flat());
        fc.pre(wanted.size <= 16);
        const saveTags = parts.map((words) => words.join(" "));
        const terms = similarSearchTerms(save("a", { tags: saveTags }));
        for (const word of wanted) expect(terms).toContain(word);
      }),
    );
  });
});

describe("rankSimilar", () => {
  it("finds an older save that shares only one tag, however short", () => {
    fc.assert(
      fc.property(tag, (shared) => {
        const item = save("a", { tags: [shared] });
        const older = save("b", { tags: [shared], _creationTime: 0 });
        expect(rankSimilar(item, [older]).map((s) => s._id)).toEqual(["b"]);
      }),
    );
  });

  it("never returns the save itself, a save not ready, or more than the limit", () => {
    const letterTag = fc
      .array(fc.stringMatching(/^[a-z]{2,8}$/), { minLength: 1, maxLength: 3 })
      .map((parts) => parts.join(" "));
    const digitTag = fc
      .array(fc.stringMatching(/^[0-9]{2,8}$/), { minLength: 1, maxLength: 3 })
      .map((parts) => parts.join(" "));
    const rows = fc
      .array(letterTag, { minLength: 1, maxLength: 4 })
      .chain((itemTags) =>
        fc.tuple(
          fc.constant(itemTags),
          fc.array(
            fc.record({
              shared: fc.subarray(itemTags),
              other: fc.array(digitTag, { maxLength: 3 }),
              status: fc.constantFrom("ready", "ready", "processing", "failed"),
              age: fc.nat({ max: 400 * 24 * 60 * 60 * 1000 }),
            }),
            { maxLength: 40, size: "max" },
          ),
        ),
      );
    let overLimit = 0;
    fc.assert(
      fc.property(rows, ([itemTags, candidateRows]) => {
        const item = save("a", { tags: itemTags });
        const candidates = candidateRows.map((row, index) =>
          save(`c${index}`, {
            tags: [...row.shared, ...row.other],
            status: row.status,
            _creationTime: NOW - row.age,
          }),
        );
        candidates.push(item);
        const ranked = rankSimilar(item, candidates);
        const readyMatches = candidateRows.filter(
          (row) => row.status === "ready" && row.shared.length > 0,
        ).length;
        if (readyMatches > SIMILAR_LIMIT) overLimit++;
        expect(ranked.length).toBe(Math.min(readyMatches, SIMILAR_LIMIT));
        for (const match of ranked) {
          expect(match._id).not.toBe(item._id);
          expect(match.status).toBe("ready");
        }
        expect(new Set(ranked.map((s) => s._id)).size).toBe(ranked.length);
      }),
    );
    expect(overLimit).toBeGreaterThan(0);
  });
});
