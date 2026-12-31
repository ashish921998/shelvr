import { loadPublicLink, type PublicLinkOutcome } from "@/lib/loadPublicLink";

type SharePreview = {
  type: "image" | "link" | "note";
  title: string;
  description?: string;
  imageUrl?: string;
  sourceUrl?: string;
  noteText?: string;
  senderName?: string;
};

export type SharePreviewOutcome = PublicLinkOutcome;

export async function loadSharePreview(
  token: string,
): Promise<{ outcome: SharePreviewOutcome; preview?: SharePreview }> {
  const result = await loadPublicLink<SharePreview>("/share/links", token);
  return result.outcome === "found"
    ? { outcome: "found", preview: result.data }
    : result;
}

export async function fetchSharePreview(
  token: string,
): Promise<SharePreview | undefined> {
  return (await loadSharePreview(token)).preview;
}
