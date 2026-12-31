import { loadPublicLink, type PublicLinkOutcome } from "@/lib/loadPublicLink";

type ListInvite = {
  inviterName?: string;
  name: string;
  placeCount: number;
  cities: string[];
  placeNames: string[];
};

export async function loadListInvite(
  token: string,
): Promise<{ outcome: PublicLinkOutcome; invite?: ListInvite }> {
  const result = await loadPublicLink<ListInvite>("/list/invites", token);
  return result.outcome === "found"
    ? { outcome: "found", invite: result.data }
    : result;
}

export function inviteHeading(invite: ListInvite): string {
  return `${invite.inviterName || "Someone"} wants to save places with you`;
}

export function inviteSummary(invite: ListInvite): string {
  const places = `${invite.placeCount} ${invite.placeCount === 1 ? "place" : "places"}`;
  return invite.cities.length > 0
    ? `${places} · ${invite.cities.join(", ")}`
    : places;
}
