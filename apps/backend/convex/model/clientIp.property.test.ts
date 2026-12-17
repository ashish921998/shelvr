import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { UNKNOWN_IP_LIMITER_KEY, ipKey } from "./clientIp";

const hextets = fc.array(fc.integer({ min: 0, max: 0xffff }), {
  minLength: 8,
  maxLength: 8,
});
const v4 = fc.tuple(
  fc.integer({ min: 0, max: 255 }),
  fc.integer({ min: 0, max: 255 }),
  fc.integer({ min: 0, max: 255 }),
  fc.integer({ min: 0, max: 255 }),
);

const plain = (h: number[]) => h.map((x) => x.toString(16)).join(":");
const padded = (h: number[]) =>
  h
    .map((x) => x.toString(16).padStart(4, "0"))
    .join(":")
    .toUpperCase();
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
  it("gives every spelling of one address the same key", () => {
    fc.assert(
      fc.property(hextets, (h) => {
        expect(ipKey(plain(h))).toBe(ipKey(padded(h)));
        expect(ipKey(` ${plain(h)} `)).toBe(ipKey(plain(h)));
      }),
    );
  });

  it("keys an IPv4-mapped IPv6 address like the IPv4 address", () => {
    fc.assert(
      fc.property(v4, (q) => {
        for (const mapped of mappedSpellings(q)) {
          expect(ipKey(mapped)).toBe(ipKey(dotted(q)));
        }
      }),
    );
  });

  it("gives different addresses different keys", () => {
    fc.assert(
      fc.property(hextets, hextets, v4, v4, (a, b, p, q) => {
        fc.pre(plain(a) !== plain(b) && dotted(p) !== dotted(q));
        expect(ipKey(plain(a))).not.toBe(ipKey(plain(b)));
        expect(ipKey(dotted(p))).not.toBe(ipKey(dotted(q)));
        expect(ipKey(dotted(p))).not.toBe(UNKNOWN_IP_LIMITER_KEY);
      }),
    );
  });

  it("puts requests with no usable address in one shared bucket", () => {
    let junk = 0;
    fc.assert(
      fc.property(
        fc.oneof(
          fc.constant(undefined),
          fc.constant(""),
          fc.string({ maxLength: 20 }).filter((s) => !/[0-9a-fA-F:.]/.test(s)),
          hextets.map((h) => `${plain(h)}%eth0`),
        ),
        (value) => {
          junk++;
          expect(ipKey(value)).toBe(UNKNOWN_IP_LIMITER_KEY);
        },
      ),
    );
    expect(junk).toBeGreaterThan(0);
  });
});
