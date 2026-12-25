import type { DatasetHeader } from "./openDataset";

export type OpenProvider = DatasetHeader["provider"];

const FORMATS: Record<OpenProvider, RegExp> = {
  overture: /^(\d{4}-\d{2}-\d{2})\.(\d{1,3})$/,
  foursquare: /^(\d{4}-\d{2}-\d{2})$/,
};

export function releaseTime(
  provider: OpenProvider,
  release: string,
  now: number,
): number {
  const [, day, patch = "0"] = FORMATS[provider].exec(release) ?? [];
  const midnight = day === undefined ? NaN : Date.parse(`${day}T00:00:00Z`);
  if (
    !Number.isFinite(midnight) ||
    new Date(midnight).toISOString().slice(0, 10) !== day
  )
    throw new Error(`Invalid ${provider} release`);
  if (!Number.isFinite(now) || midnight > now)
    throw new Error(`Future ${provider} release`);
  return midnight + Number(patch);
}
