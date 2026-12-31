import { loadPublicLink, type PublicLinkOutcome } from "@/lib/loadPublicLink";

export type SharePreview = {
  type: "image" | "link" | "note";
  title: string;
  description?: string;
  imageUrl?: string;
  sourceUrl?: string;
  noteText?: string;
  senderName?: string;
};

export async function loadSharePreview(
  token: string,
): Promise<{ outcome: PublicLinkOutcome; preview?: SharePreview }> {
  const result = await loadPublicLink<SharePreview>("/share/links", token);
  return result.outcome === "found"
    ? { outcome: "found", preview: result.data }
    : result;
}
