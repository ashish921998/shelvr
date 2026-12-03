const MAX_SEARCH_NOTE_CHARS = 8000;

const MAX_SEARCH_CONTENT_CHARS = 8000;

/** Convex tokenizes punctuation too and accepts at most 16 search terms. */
export function searchQueryText(query: string): string {
  return (query.toLowerCase().match(/[\p{Alphabetic}\p{Number}]+/gu) ?? [])
    .slice(0, 16)
    .join(" ");
}

type SearchParts = {
  title?: string;
  description?: string;
  tags: string[];
  siteName?: string;
  note?: string;
  content?: string;
  cities?: string[];
  places?: string[];
  placePins?: { name: string }[];
};

export function buildSearchText(parts: SearchParts): string {
  const text = searchableText(parts);
  const words =
    text.normalize("NFC").match(/[\p{Alphabetic}\p{Number}]+/gu) ?? [];
  const unaccented = new Set(
    words
      .map((word) =>
        word
          .normalize("NFD")
          .replace(/(\p{Script=Latin})\p{Mn}+/gu, "$1")
          .normalize("NFC"),
      )
      .filter((word, index) => word !== words[index]),
  );
  return unaccented.size === 0 ? text : `${text} ${[...unaccented].join(" ")}`;
}

export function searchableText(parts: SearchParts): string {
  return [
    parts.title,
    ...(parts.cities ?? []),
    ...(parts.places ?? []),
    ...(parts.placePins ?? []).map((pin) => pin.name),
    parts.description,
    ...parts.tags,
    parts.siteName,
    parts.note?.slice(0, MAX_SEARCH_NOTE_CHARS),
    parts.content?.slice(0, MAX_SEARCH_CONTENT_CHARS),
  ]
    .filter((p): p is string => typeof p === "string" && p.length > 0)
    .join(" ")
    .toLowerCase();
}
