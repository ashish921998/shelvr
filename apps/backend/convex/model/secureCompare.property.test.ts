// @vitest-environment edge-runtime
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { constantTimeBytesEqual, secureCompare } from "./secureCompare";

const secret = fc.string({ maxLength: 40 });

describe("secret comparison", () => {
  it("agrees with equality for any pair, including near misses", async () => {
    let nearMisses = 0;
    await fc.assert(
      fc.asyncProperty(
        secret,
        fc.nat(),
        fc.string({ minLength: 1, maxLength: 1 }),
        async (expected, at, replacement) => {
          const index = expected.length === 0 ? 0 : at % expected.length;
          const nearMiss =
            expected.slice(0, index) + replacement + expected.slice(index + 1);
          if (nearMiss !== expected) nearMisses++;
          for (const provided of [expected, nearMiss, expected + "x"]) {
            expect(await secureCompare(expected, provided)).toBe(
              expected === provided,
            );
          }
        },
      ),
    );
    expect(nearMisses).toBeGreaterThan(0);
  });

  it("sees a difference in any byte position", () => {
    fc.assert(
      fc.property(
        fc.uint8Array({ minLength: 1, maxLength: 64 }),
        fc.nat(),
        fc.integer({ min: 1, max: 255 }),
        (bytes, at, flip) => {
          const other = bytes.slice();
          other[at % bytes.length] ^= flip;
          expect(constantTimeBytesEqual(bytes, bytes.slice())).toBe(true);
          expect(constantTimeBytesEqual(bytes, other)).toBe(false);
          expect(constantTimeBytesEqual(bytes, bytes.slice(1))).toBe(false);
        },
      ),
    );
  });
});
