"use node";

import type { Id } from "../_generated/dataModel";
import {
  isGoogleMapsUrl,
  isYouTubeShort,
  linkSource,
  shortFormSource,
  type LinkSource,
} from "./externalUrl";
import {
  safeFetch,
  BROWSER_USER_AGENT,
  PageFetchError,
  isPageFetchError,
  fetchPage,
  captionText,
  withLinkedRecipe,
  imageAspectRatio,
  type PageData,
} from "./pageReadCore";
import { fetchTikTok } from "./readers/tiktok";
import { fetchYouTube } from "./readers/youtube";
import { fetchXPost } from "./readers/x";
import { fetchInstagram } from "./readers/instagram";
import { fetchPinterestPin } from "./readers/pinterest";
import { fetchGoogleMapsList } from "./readers/googleMaps";

export {
  extractBodyText,
  fetchImageAspectRatio,
  firstLinkedUrl,
  fetchErrorCategory,
  PROMPT_CONTENT_CHARS,
} from "./pageReadCore";
export type { PageData } from "./pageReadCore";
export { fetchXoEmbed, fetchXPost } from "./readers/x";
export { parseInstagramEmbed, fetchInstagram } from "./readers/instagram";
export { pinterestPage } from "./readers/pinterest";

const MAX_POSTER_BYTES = 8 * 1024 * 1024;

export type StoredPoster = {
  storageId?: Id<"_storage">;
  aspectRatio?: number;
};

export async function storePoster(
  ctx: { storage: { store: (blob: Blob) => Promise<Id<"_storage">> } },
  imageUrl: string,
): Promise<StoredPoster> {
  const result = await safeFetch(imageUrl, {
    timeoutMs: 10000,
    maxBytes: MAX_POSTER_BYTES,
    allowContentType: (ct) =>
      ct.startsWith("image/jpeg") ||
      ct.startsWith("image/png") ||
      ct.startsWith("image/webp"),
    headers: { "User-Agent": BROWSER_USER_AGENT },
  });
  if (!result.ok) {
    return {};
  }
  const aspectRatio = imageAspectRatio(result.bytes);
  try {
    const storageId = await ctx.storage.store(
      new Blob([new Uint8Array(result.bytes)], {
        type: result.contentType.split(";")[0],
      }),
    );
    return { storageId, aspectRatio };
  } catch {
    return { aspectRatio };
  }
}

export function pageGone(status: number | undefined): boolean {
  return status === 404 || status === 410;
}

export function linkEnrichment(
  read: { status: "ok"; page: PageData } | { status: "unreadable" } | undefined,
): "partial" | "no_article" | undefined {
  if (read === undefined) {
    return undefined;
  }
  if (read.status === "unreadable" || read.page.incomplete) {
    return "partial";
  }
  return read.page.content || read.page.media?.length
    ? undefined
    : "no_article";
}

type PageRead =
  | PageReadOk
  | { status: "gone"; error: PageFetchError }
  | { status: "unreadable"; error: PageFetchError };

type PageReadOk = {
  status: "ok";
  page: PageData;
  askForRecipe: boolean;
  shortForm?: ShortFormSource;
};

export type ShortFormSource =
  | NonNullable<ReturnType<typeof shortFormSource>>
  | { site: "YouTube"; video: boolean };

function readerShortForm(url: string): ShortFormSource | undefined {
  return (
    shortFormSource(url) ??
    (isYouTubeShort(url) ? { site: "YouTube", video: true } : undefined)
  );
}

export type LinkRead = PageReadOk | { status: "unreadable" };

function mayAskForRecipe(page: PageData): boolean {
  return (
    page.recipe === undefined &&
    page.truncated !== true &&
    page.caption === true &&
    captionText(page) !== undefined
  );
}

async function asCaption(read: Promise<PageData>): Promise<PageData> {
  return { ...(await read), caption: true };
}

async function asInstagramCaption(read: Promise<PageData>): Promise<PageData> {
  const page = await read;
  return page.content === undefined ? page : { ...page, caption: true };
}

type ReadOptions = {
  /** Skip the linked-recipe fetches a caption may trigger, for callers that only want the caption. */
  captionOnly?: boolean;
  claimPaidRead?: () => Promise<boolean>;
  measureHero?: boolean;
};

const SOURCE_READERS = {
  tiktok: async (url, { captionOnly, claimPaidRead }) => {
    const page = await asCaption(fetchTikTok(url, claimPaidRead));
    return captionOnly ? page : withLinkedRecipe(page);
  },
  x: async (url) => withLinkedRecipe(await asCaption(fetchXPost(url))),
  instagram: async (url, { captionOnly, measureHero }) => {
    const page = await asInstagramCaption(fetchInstagram(url, { measureHero }));
    return captionOnly ? page : withLinkedRecipe(page);
  },
  pinterest: fetchPinterestPin,
  youtube: fetchYouTube,
} satisfies Record<
  LinkSource,
  (url: string, options: ReadOptions) => Promise<PageData>
>;

async function readUnsourced(url: string): Promise<PageData> {
  const list = isGoogleMapsUrl(url)
    ? await fetchGoogleMapsList(url)
    : undefined;
  return list ?? (await fetchPage(url));
}

const MAX_PAGE_FIELD_CHARS = {
  title: 300,
  description: 2000,
  siteName: 200,
  author: 200,
} as const;

function boundedPage(page: PageData): PageData {
  const bounded = { ...page };
  for (const field of Object.keys(
    MAX_PAGE_FIELD_CHARS,
  ) as (keyof typeof MAX_PAGE_FIELD_CHARS)[]) {
    const value = page[field];
    const max = MAX_PAGE_FIELD_CHARS[field];
    if (value !== undefined && value.length > max) {
      bounded[field] = value.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
    }
  }
  return bounded;
}

export async function readPage(
  url: string,
  options: ReadOptions = {},
): Promise<PageRead> {
  try {
    const source = linkSource(url);
    const page = boundedPage(
      source
        ? await SOURCE_READERS[source](url, options)
        : await readUnsourced(url),
    );
    const urlShortForm = readerShortForm(url);
    const shortForm = urlShortForm && {
      ...urlShortForm,
      video: urlShortForm.video || page.video === true,
    };
    return {
      status: "ok",
      page,
      askForRecipe: mayAskForRecipe(page),
      ...(shortForm ? { shortForm } : {}),
    };
  } catch (error) {
    if (!isPageFetchError(error)) {
      throw error;
    }
    return pageGone(error.status)
      ? { status: "gone", error }
      : { status: "unreadable", error };
  }
}
