import * as fc from "fast-check";
import ipaddr from "ipaddr.js";
import { describe, expect, it, vi } from "vitest";

import { MockAgent } from "undici";

import { decodeWithContentType, isPublicAddress, safeFetch } from "./safeFetch";

const octet = fc.integer({ min: 0, max: 255 });

function inRange(base: [number, number, number, number], prefix: number) {
  const start =
    ((base[0] << 24) | (base[1] << 16) | (base[2] << 8) | base[3]) >>> 0;
  return fc.integer({ min: 0, max: 2 ** (32 - prefix) - 1 }).map((offset) => {
    const n = (start + offset) >>> 0;
    return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  });
}

const PRIVATE = fc.oneof(
  inRange([0, 0, 0, 0], 8),
  inRange([10, 0, 0, 0], 8),
  inRange([100, 64, 0, 0], 10),
  inRange([127, 0, 0, 0], 8),
  inRange([169, 254, 0, 0], 16),
  inRange([172, 16, 0, 0], 12),
  inRange([192, 168, 0, 0], 16),
  inRange([224, 0, 0, 0], 4),
  inRange([240, 0, 0, 0], 4),
);

const dotted = (o: number[]) => o.join(".");
const mappedHex = (o: number[]) =>
  `::ffff:${((o[0] << 8) | o[1]).toString(16)}:${((o[2] << 8) | o[3]).toString(16)}`;

describe("isPublicAddress", () => {
  it("never allows a private or reserved IPv4, in any spelling", () => {
    fc.assert(
      fc.property(PRIVATE, (o) => {
        expect(isPublicAddress(dotted(o))).toBe(false);
        expect(isPublicAddress(`::ffff:${dotted(o)}`)).toBe(false);
        expect(isPublicAddress(mappedHex(o))).toBe(false);
      }),
    );
  });

  it("answers the same for an IPv4 and its IPv4-mapped IPv6 forms", () => {
    fc.assert(
      fc.property(fc.tuple(octet, octet, octet, octet), (o) => {
        const plain = isPublicAddress(dotted(o));
        expect(isPublicAddress(`::ffff:${dotted(o)}`)).toBe(plain);
        expect(isPublicAddress(mappedHex(o))).toBe(plain);
      }),
    );
  });

  it("never allows a string that is not an IP address", () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        fc.pre(!ipaddr.isValid(s));
        expect(isPublicAddress(s)).toBe(false);
      }),
    );
  });
});

describe("safeFetch truncation", () => {
  it("reports a body truncated exactly when bytes were dropped, and keeps the front of it", async () => {
    let dropped = 0;
    let whole = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 300 }),
        fc.constantFrom(-1, 0, 0, 1, 7, 150),
        fc.boolean(),
        async (maxBytes, delta, declareLength) => {
          const length = Math.max(0, maxBytes + delta);
          const body = Buffer.from(
            Array.from({ length }, (_, index) => (index * 7 + 3) % 251),
          );
          const agent = new MockAgent();
          agent.disableNetConnect();
          agent
            .get("http://a.test")
            .intercept({ method: "GET", path: "/" })
            .reply(200, body, {
              headers: {
                "content-type": "text/html",
                ...(declareLength ? { "content-length": String(length) } : {}),
              },
            });
          const result = await safeFetch("http://a.test/", {
            timeoutMs: 2000,
            maxBytes,
            dispatcher: agent,
            onOverflow: "truncate",
          });
          expect(result.ok).toBe(true);
          if (!result.ok) return;
          const expectedLength = Math.min(length, maxBytes);
          expect(Array.from(result.bytes)).toEqual(
            Array.from(body.subarray(0, expectedLength)),
          );
          expect(result.truncated).toBe(length > maxBytes ? true : undefined);
          if (length > maxBytes) dropped++;
          else whole++;
        },
      ),
      { numRuns: 60 },
    );
    expect(dropped).toBeGreaterThan(0);
    expect(whole).toBeGreaterThan(0);
  });
});

describe("decodeWithContentType", () => {
  const LABELS = [
    "windows-1252",
    "cp1252",
    "x-cp1252",
    "iso-8859-1",
    "latin1",
    "ISO-8859-1",
    "us-ascii",
    "ascii",
    "l1",
  ];

  const C1 = [
    0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030,
    0x160, 0x2039, 0x152, 0x8d, 0x17d, 0x8f, 0x90, 0x2018, 0x2019, 0x201c,
    0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122, 0x161, 0x203a, 0x153, 0x9d,
    0x17e, 0x178,
  ];
  const windows1252 = (bytes: Uint8Array) =>
    String.fromCharCode(
      ...Array.from(bytes, (b) => (b >= 0x80 && b < 0xa0 ? C1[b - 0x80]! : b)),
    );
  const RealTextDecoder = TextDecoder;
  class LatinOneTextDecoder extends RealTextDecoder {
    constructor(label?: string, options?: TextDecoderOptions) {
      super(LABELS.includes(label ?? "") ? "utf-8" : label, options);
      this.latin1 = LABELS.includes(label ?? "");
    }
    private readonly latin1: boolean;
    override decode(input?: AllowSharedBufferSource): string {
      if (!this.latin1 || !input) return super.decode(input);
      return String.fromCharCode(...new Uint8Array(input as ArrayBuffer));
    }
  }

  it("decodes every windows-1252 label byte by byte the way the WHATWG table does", () => {
    vi.stubGlobal("TextDecoder", LatinOneTextDecoder);
    try {
      fc.assert(
        fc.property(
          fc.uint8Array({ maxLength: 64 }),
          fc.constantFrom(...LABELS),
          fc.constantFrom("", '"', "'"),
          (bytes, label, quote) => {
            expect(
              decodeWithContentType(
                bytes,
                `text/html; charset=${quote}${label}${quote}`,
              ),
            ).toBe(windows1252(bytes));
          },
        ),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("decodes the C1 range to the table's characters, not to control codes", () => {
    const c1 = Uint8Array.from({ length: 32 }, (_, index) => 0x80 + index);
    const decoded = decodeWithContentType(
      c1,
      "text/html; charset=windows-1252",
    );
    expect(decoded).toBe(windows1252(c1));
    expect(decoded.charCodeAt(0)).toBe(0x20ac);
  });
});
