import { loadPublicLink, type PublicLinkOutcome } from "@/lib/loadPublicLink";

export type PlanSharePlace = {
  key: string;
  name: string;
  area?: string;
  why: string;
  imageUrl?: string;
};

type PlanShare = {
  senderName?: string;
  city?: string;
  expiresAt: number;
  places: PlanSharePlace[];
};

export async function loadPlanShare(
  token: string,
): Promise<{ outcome: PublicLinkOutcome; share?: PlanShare }> {
  const result = await loadPublicLink<PlanShare>("/plan/shares", token);
  return result.outcome === "found"
    ? { outcome: "found", share: result.data }
    : result;
}

export function planTitle(share: PlanShare | undefined): string {
  const owner = share?.senderName
    ? `${share.senderName}’s shortlist`
    : "A shortlist";
  return share?.city ? `${owner} for ${share.city}` : owner;
}
