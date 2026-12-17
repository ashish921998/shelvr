import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { recipeFromMarkup } from "./pageReadCore";

const line = fc.stringMatching(/^[a-z]{1,8}( [a-z]{1,8}){0,2}$/);
const recipe = fc.record({
  ingredients: fc.array(line, { minLength: 1, maxLength: 5 }),
  steps: fc.array(line, { minLength: 1, maxLength: 5 }),
});

const wrappers: [string, string][] = [
  ["", ""],
  ["<!--", "-->"],
  ["<!--", "--!>"],
  ["<!--\n", "\n--!>\n"],
  ["//<![CDATA[\n", "\n//]]>"],
];

describe("a JSON-LD recipe wrapped for old browsers", () => {
  it("is read the same whichever way its wrapper is closed", () => {
    fc.assert(
      fc.property(recipe, fc.constantFrom(...wrappers), (r, [open, close]) => {
        const json = JSON.stringify({
          "@type": "Recipe",
          recipeIngredient: r.ingredients,
          recipeInstructions: r.steps,
        });
        const html = `<html><head><script type="application/ld+json">${open}${json}${close}</script></head><body></body></html>`;
        expect(recipeFromMarkup(html, undefined)).toMatchObject(r);
      }),
    );
  });
});
