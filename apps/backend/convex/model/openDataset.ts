import { type Infer, v } from "convex/values";
import { stableJson } from "./stableJson";

export const openProviderValidator = v.union(
  v.literal("overture"),
  v.literal("foursquare"),
);

export const coverageValidator = v.object({
  west: v.number(),
  south: v.number(),
  east: v.number(),
  north: v.number(),
});

export type Coverage = Infer<typeof coverageValidator>;

export type DatasetHeader = {
  provider: Infer<typeof openProviderValidator>;
  release: string;
  coverage: Coverage;
  batches: number;
  records: number;
  unidentified: number;
};

async function sha256(text: string): Promise<string> {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export const batchDigest = (places: readonly unknown[]) =>
  sha256(stableJson(places));

export const headerDigest = ({
  provider,
  release,
  coverage,
  batches,
  records,
  unidentified,
}: DatasetHeader) =>
  sha256(
    stableJson({
      provider,
      release,
      coverage,
      batches,
      records,
      unidentified,
    }),
  );

export const linkDigest = (batch: string, rest: string) =>
  sha256(`${batch}${rest}`);

export const datasetChecksum = async (header: DatasetHeader, first: string) =>
  linkDigest(await headerDigest(header), first);

export async function digestChain(
  header: DatasetHeader,
  batchDigests: readonly string[],
): Promise<string[]> {
  const chain = [await headerDigest(header)];
  for (const digest of batchDigests.toReversed())
    chain.push(await linkDigest(digest, chain[chain.length - 1]));
  return chain.reverse();
}

export function validCoverage({ west, south, east, north }: Coverage) {
  return (
    [west, east].every((degrees) => Math.abs(degrees) <= 180) &&
    [south, north].every((degrees) => Math.abs(degrees) <= 90) &&
    south <= north
  );
}

export function covers(
  { west, south, east, north }: Coverage,
  { lat, lng }: { lat: number; lng: number },
): boolean {
  const withinLongitude =
    west <= east ? lng >= west && lng <= east : lng >= west || lng <= east;
  return lat >= south && lat <= north && withinLongitude;
}

export const isCovered = (
  { lat, lng }: { lat?: number; lng?: number },
  areas: readonly Coverage[],
) =>
  lat !== undefined &&
  lng !== undefined &&
  areas.some((area) => covers(area, { lat, lng }));
