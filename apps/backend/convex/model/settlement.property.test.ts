import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Doc, Id } from "../_generated/dataModel";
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
    keepTitle: fc.boolean(),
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

  it("keeps the title when the run asks to keep it", () => {
    fc.assert(
      fc.property(item, run, fc.boolean(), (saved, settlement, aiAllowed) => {
        fc.pre(saved.title !== undefined);
        const patch = completionPatch(
          saved,
          { ...settlement, keepTitle: true },
          aiAllowed,
        );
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
        if (saved.titleSource !== "user" && settlement.keepTitle !== true) {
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
