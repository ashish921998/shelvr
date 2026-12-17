import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { Id } from "../_generated/dataModel";
import { heifMediaType } from "./imagePolicy";
import { readStoredImage } from "./storedImage";

const ascii = (text: string) => Array.from(text, (c) => c.charCodeAt(0));

const BRANDS: Record<string, string | undefined> = {
  avif: "image/avif",
  avis: "image/avif",
  heic: "image/heic",
  heix: "image/heic",
  hevc: "image/heic",
  hevx: "image/heic",
  mif1: "image/heif",
  msf1: "image/heif",
  isom: undefined,
  mp42: undefined,
  qt__: undefined,
} as const;
const brand = fc.constantFrom(
  ...(Object.keys(BRANDS) as (keyof typeof BRANDS)[]),
);
const RANK = ["image/avif", "image/heic", "image/heif"];

function box(
  major: string,
  minor: number[],
  compatible: string[],
  tail: number,
) {
  const body = [
    ...ascii("ftyp"),
    ...ascii(major),
    ...minor,
    ...compatible.flatMap(ascii),
  ];
  const size = body.length + 4;
  return Uint8Array.from([
    0,
    0,
    (size >> 8) & 255,
    size & 255,
    ...body,
    ...Array(tail).fill(7),
  ]);
}

function expected(brands: string[]): string | undefined {
  const types = brands
    .map((b) => BRANDS[b])
    .filter((t): t is string => t !== undefined);
  return RANK.find((t) => types.includes(t));
}

const heifFile = fc.record({
  major: brand,
  compatible: fc.array(brand, { maxLength: 6 }),
  minor: fc.array(fc.integer({ min: 0, max: 255 }), {
    minLength: 4,
    maxLength: 4,
  }),
  tail: fc.nat({ max: 40 }),
});

describe("heifMediaType", () => {
  it("names a picture from the brands in its ftyp header, avif before heic before heif", () => {
    let named = 0;
    fc.assert(
      fc.property(heifFile, ({ major, compatible, minor, tail }) => {
        const result = heifMediaType(box(major, minor, compatible, tail));
        expect(result).toBe(expected([major, ...compatible]));
        if (result) named++;
      }),
    );
    expect(named).toBeGreaterThan(0);
  });

  it("ignores a brand written in the minor-version slot", () => {
    fc.assert(
      fc.property(fc.constantFrom("avif", "heic", "mif1"), (hidden) => {
        expect(
          heifMediaType(box("isom", ascii(hidden), ["mp42"], 0)),
        ).toBeUndefined();
      }),
    );
  });

  it("names nothing for bytes that are not a whole ftyp box", () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 80 }), (bytes) => {
        fc.pre(String.fromCharCode(...bytes.subarray(4, 8)) !== "ftyp");
        expect(heifMediaType(bytes)).toBeUndefined();
      }),
    );
    const whole = box("heic", [0, 0, 0, 0], ["mif1"], 0);
    expect(heifMediaType(whole.subarray(0, 15))).toBeUndefined();
    const lying = Uint8Array.from(whole);
    lying[3] = 250;
    expect(heifMediaType(lying)).toBeUndefined();
  });
});

describe("readStoredImage", () => {
  const storage = (bytes: Uint8Array, type: string) => ({
    get: async () => new Blob([bytes as BlobPart], { type }),
  });
  const id = "kg2stored" as Id<"_storage">;

  it("trusts the header over a missing or wrong stored type", () =>
    fc.assert(
      fc.asyncProperty(
        heifFile,
        fc.constantFrom(
          "",
          "application/octet-stream",
          "image/jpeg",
          "text/plain",
        ),
        async ({ major, compatible, minor, tail }, type) => {
          const bytes = box(major, minor, compatible, tail);
          const sniffed = expected([major, ...compatible]);
          const { mediaType } = await readStoredImage(storage(bytes, type), id);
          expect(mediaType).toBe(
            sniffed ?? (type.startsWith("image/") ? type : undefined),
          );
        },
      ),
    ));
});
