import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Doc, Id } from "../_generated/dataModel";
import { linkEnrichment } from "./pageRead";
import {
  completionPatch,
  failurePatch,
  type Classification,
  type Reading,
} from "./settlement";

const text = fc.string({ maxLength: 24 });
const words = fc.array(fc.string({ minLength: 1, maxLength: 12 }), {
  maxLength: 4,
});

const item = fc
  .record(
    {
      status: fc.constantFrom("processing", "ready", "failed"),
      title: text,
      titleSource: fc.constant("user"),
      description: text,
      tags: words,
      cities: words,
      places: words,
      placesEdited: fc.boolean(),
      enrichment: fc.constantFrom("partial", "no_article"),
    },
    { requiredKeys: ["status", "tags"] },
  )
  .map(
    (fields) =>
      ({
        _id: "item" as Id<"items">,
        _creationTime: 0,
        userId: "owner",
        type: "link",
        searchText: "",
        ...fields,
      }) as Doc<"items">,
  );

const reading: fc.Arbitrary<Reading> = fc.record(
  { title: text, description: text, content: text, siteName: text },
  { requiredKeys: [] },
);

const classification: fc.Arbitrary<Classification> = fc.record(
  {
    title: text,
    description: text,
    tags: words,
    cities: words,
    places: words,
  },
  { requiredKeys: ["description", "tags"] },
);

const run = fc.record(
  {
    reading,
    classification,
  },
  { requiredKeys: ["reading"] },
);

describe("completionPatch never overwrites what the person wrote", () => {
  it("keeps a title the person set, whatever the run brings (pr68)", () => {
    fc.assert(
      fc.property(item, run, fc.boolean(), (saved, settlement, aiAllowed) => {
        fc.pre(saved.titleSource === "user" && saved.title !== undefined);
        const patch = completionPatch(saved, settlement, aiAllowed);
        expect(patch.title).toBe(saved.title);
      }),
    );
  });

  it("keeps the cities and places the person edited (pr68)", () => {
    fc.assert(
      fc.property(item, run, fc.boolean(), (saved, settlement, aiAllowed) => {
        fc.pre(saved.placesEdited === true);
        const patch = completionPatch(saved, settlement, aiAllowed);
        expect(patch.cities).toEqual(saved.cities ?? []);
        expect(patch.places).toEqual(saved.places ?? []);
      }),
    );
  });

  it("writes none of the model's words without AI permission", () => {
    fc.assert(
      fc.property(item, run, (saved, settlement) => {
        const patch = completionPatch(saved, settlement, false);
        expect(patch.tags).toEqual(saved.tags);
        expect(patch.cities ?? []).toEqual(saved.cities ?? []);
        expect(patch.places ?? []).toEqual(saved.places ?? []);
        if (saved.titleSource !== "user") {
          expect(patch.title).toBe(settlement.reading.title ?? saved.title);
        }
      }),
    );
  });
});

describe("failurePatch", () => {
  it("keeps a settled save ready when a late run fails, for every failure reason (#652)", () => {
    fc.assert(
      fc.property(
        item,
        fc.constantFrom("not_found", "error", "image_too_large"),
        (saved, reason) => {
          fc.pre(saved.status === "ready");
          expect(failurePatch(saved, reason)).toBeNull();
        },
      ),
    );
  });

  it("only ever marks a save failed or ready", () => {
    fc.assert(
      fc.property(
        item,
        fc.constantFrom("not_found", "error", "image_too_large"),
        (saved, reason) => {
          const patch = failurePatch(saved, reason);
          if (patch === null) return;
          expect(["failed", "ready"]).toContain(patch.status);
          if (patch.status === "failed") {
            expect(patch.failureReason).toBe(reason);
          }
        },
      ),
    );
  });
});

const media = fc.array(
  fc.record({
    kind: fc.constantFrom("photo", "video", "gif"),
    imageUrl: fc.webUrl(),
    aspectRatio: fc.double({ min: 0.1, max: 3, noNaN: true }),
  }),
  { minLength: 1, maxLength: 3 },
);
const some = <T>(a: fc.Arbitrary<T>) => fc.option(a, { nil: undefined });
const nonEmpty = fc.string({ minLength: 1, maxLength: 24 });

const earlierSave = fc
  .record({
    enrichment: fc.constantFrom("partial", "no_article", undefined),
    content: some(nonEmpty),
    author: some(nonEmpty),
    heroImageUrl: some(fc.webUrl()),
    media: some(media),
    recipe: some(
      fc.record({
        name: nonEmpty,
        ingredients: fc.array(nonEmpty, { maxLength: 3 }),
        steps: fc.array(nonEmpty, { maxLength: 3 }),
      }),
    ),
  })
  .map(
    (fields) =>
      ({
        _id: "item" as Id<"items">,
        _creationTime: 0,
        userId: "owner",
        type: "link",
        status: "processing",
        searchText: "",
        tags: [],
        ...fields,
      }) as Doc<"items">,
  );

const newReading: fc.Arbitrary<Reading> = fc.record(
  {
    content: nonEmpty,
    author: nonEmpty,
    heroImageUrl: fc.webUrl(),
    media,
    recipe: fc.record({
      name: nonEmpty,
      ingredients: fc.array(nonEmpty, { maxLength: 3 }),
      steps: fc.array(nonEmpty, { maxLength: 3 }),
    }),
  },
  { requiredKeys: [] },
);

const aClassification: Classification = { description: "d", tags: [] };

describe("completionPatch on a retry", () => {
  const fieldsOf = [
    "content",
    "author",
    "heroImageUrl",
    "media",
    "recipe",
  ] as const;

  it("keeps each field the new reading lacks only when the earlier save was partial, and takes each it has (#652, #103)", () => {
    let kept = 0;
    let dropped = 0;
    fc.assert(
      fc.property(earlierSave, newReading, (saved, reading) => {
        const patch = completionPatch(
          saved,
          { reading, classification: aClassification },
          true,
        );
        for (const field of fieldsOf) {
          const fresh = reading[field];
          const expected =
            fresh !== undefined && fresh !== ""
              ? fresh
              : saved.enrichment === "partial"
                ? saved[field]
                : undefined;
          expect(patch[field]).toEqual(expected);
          expect(field in patch).toBe(true);
          if (fresh === undefined && saved[field] !== undefined) {
            if (saved.enrichment === "partial") kept++;
            else dropped++;
          }
        }
      }),
    );
    expect(kept).toBeGreaterThan(0);
    expect(dropped).toBeGreaterThan(0);
  });

  it("always settles the save ready and clears the earlier failure reason (#16, #23)", () => {
    fc.assert(
      fc.property(
        earlierSave,
        newReading,
        fc.boolean(),
        (saved, reading, ai) => {
          const patch = completionPatch(
            { ...saved, failureReason: "error" },
            { reading: { ...reading, enrichment: "no_article" } },
            ai,
          );
          expect(patch.status).toBe("ready");
          expect("failureReason" in patch).toBe(true);
          expect(patch.failureReason).toBeUndefined();
        },
      ),
    );
  });
});

describe("failurePatch on an unsettled save", () => {
  it("returns a partial save to Home and fails any other save with the reason (#652)", () => {
    let partial = 0;
    fc.assert(
      fc.property(
        item,
        fc.constantFrom("not_found", "error", "image_too_large"),
        (saved, reason) => {
          fc.pre(saved.status !== "ready");
          const patch = failurePatch(saved, reason);
          if (saved.enrichment === "partial") {
            partial++;
            expect(patch).toEqual({ status: "ready" });
          } else {
            expect(patch).toEqual({ status: "failed", failureReason: reason });
          }
        },
      ),
    );
    expect(partial).toBeGreaterThan(0);
  });
});

describe("linkEnrichment", () => {
  const page = fc.record(
    {
      content: nonEmpty,
      media,
      incomplete: fc.constant(true as const),
    },
    { requiredKeys: [] },
  );
  const read: fc.Arbitrary<Parameters<typeof linkEnrichment>[0]> = fc.oneof(
    fc.constant(undefined),
    fc.constant({ status: "unreadable" as const }),
    page.map((p) => ({ status: "ok" as const, page: p })),
    fc.constant({ status: "ok" as const, page: {} }),
    fc.constant({ status: "ok" as const, page: { media: [] as [] } }),
  );

  it("is partial for an unreadable or incomplete read, never no_article for a page with text or media (#86, #103)", () => {
    const seen = new Set<string | undefined>();
    fc.assert(
      fc.property(read, (r) => {
        const got = linkEnrichment(r);
        seen.add(got);
        if (r === undefined) {
          expect(got).toBeUndefined();
        } else if (r.status === "unreadable" || r.page.incomplete) {
          expect(got).toBe("partial");
        } else if (r.page.content || r.page.media?.length) {
          expect(got).toBeUndefined();
        } else {
          expect(got).toBe("no_article");
        }
      }),
    );
    expect(seen).toEqual(new Set([undefined, "partial", "no_article"]));
  });
});
