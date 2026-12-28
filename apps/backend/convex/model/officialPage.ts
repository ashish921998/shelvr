"use node";

import { parseHTML } from "linkedom";

import { normalizeExternalUrl } from "./externalUrl";
import { SHELVR_USER_AGENT } from "./pageReadCore";
import {
  decodeWithContentType,
  safeFetch,
  type SafeFetchError,
} from "./safeFetch";

const TIMEOUT_MS = 10_000;
const MAX_BYTES = 1024 * 1024;
const MAX_BLOCKS = 20;

const isHtml = (contentType: string) =>
  /^(?:text\/html|application\/xhtml\+xml)\s*(?:;|$)/.test(contentType);

export async function readOfficialPage(
  url: string,
): Promise<
  { blocks: string[] } | { problem: SafeFetchError | "malformed_data" }
> {
  const page = await safeFetch(url, {
    timeoutMs: TIMEOUT_MS,
    maxBytes: MAX_BYTES,
    maxRedirects: 0,
    onOverflow: "error",
    allowContentType: isHtml,
    headers: {
      "User-Agent": SHELVR_USER_AGENT,
      Accept: "text/html,application/xhtml+xml",
    },
  });
  if (!page.ok) return { problem: page.code };
  if (page.finalUrl !== normalizeExternalUrl(url))
    return { problem: "redirect_limit" };
  return jsonLdBlocks(decodeWithContentType(page.bytes, page.contentType));
}

export function jsonLdBlocks(
  html: string,
): { blocks: string[] } | { problem: "malformed_data" } {
  try {
    const { document } = parseHTML(html);
    const blocks = [...document.querySelectorAll("script[type]")]
      .filter((script) => isJsonLd(script.getAttribute("type") ?? ""))
      .map((script) => script.textContent ?? "");
    return blocks.length > MAX_BLOCKS
      ? { problem: "malformed_data" }
      : { blocks };
  } catch {
    return { problem: "malformed_data" };
  }
}

const isJsonLd = (type: string) =>
  type.split(";")[0].trim().toLowerCase() === "application/ld+json";
