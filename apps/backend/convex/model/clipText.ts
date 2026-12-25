/** Cuts to at most `max` UTF-16 units. Convex rejects text that ends in half of an emoji. */
export function clipText(text: string, max: number): string {
  return text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
}
