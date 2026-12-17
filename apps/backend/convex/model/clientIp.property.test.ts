import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { ipKey } from "./clientIp";

const v4 = fc.tuple(
  fc.integer({ min: 0, max: 255 }),
  fc.integer({ min: 0, max: 255 }),
  fc.integer({ min: 0, max: 255 }),
  fc.integer({ min: 0, max: 255 }),
);

const dotted = (q: number[]) => q.join(".");
const mappedSpellings = (q: number[]) => {
  const hi = ((q[0]! << 8) | q[1]!).toString(16);
  const lo = ((q[2]! << 8) | q[3]!).toString(16);
  return [
    `::ffff:${dotted(q)}`,
    `::FFFF:${dotted(q)}`,
    `0:0:0:0:0:ffff:${dotted(q)}`,
    `::ffff:${hi}:${lo}`,
    `0000:0000:0000:0000:0000:ffff:${hi}:${lo}`,
  ];
};

describe("rate limiter keys per client address", () => {
  it("keys an IPv4-mapped IPv6 address like the IPv4 address", () => {
    fc.assert(
      fc.property(v4, (q) => {
        for (const mapped of mappedSpellings(q)) {
          expect(ipKey(mapped)).toBe(ipKey(dotted(q)));
        }
      }),
    );
  });
});
