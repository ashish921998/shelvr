export const searchTerms = (text: string) =>
  text
    .normalize("NFC")
    .toLowerCase()
    .match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu) ?? [];

export const foldTerm = (term: string) =>
  term.normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC");

export const foldedSearchName = (name: string) =>
  searchTerms(name).map(foldTerm).join(" ");
