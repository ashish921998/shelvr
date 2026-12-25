import { z } from "zod";
import { env } from "../_generated/server";
import { logEvent } from "./log";
import { clipText } from "./clipText";

const TREG_ORIGIN = "https://treg.to";

const TREG_TIMEOUT_MS = 15_000;

const MONID_RUN_URL = "https://api.monid.ai/v1/run";

const MONID_TIMEOUT_MS = 10_000;

const MAX_RESPONSE_CHARS = 512 * 1024;

export const MAX_TRANSCRIPT_CHARS = 6000;

export type TranscriptSite = "TikTok" | "Instagram" | "YouTube";

export type TranscriptResult =
  | { status: "ok"; text: string }
  | { status: "none" }
  | { status: "failed"; errorCategory: string };

type ProviderReply =
  | { status: "ok"; payload: unknown }
  | { status: "none" }
  | { status: "failed"; errorCategory: string };

export function transcriptToken(): string | undefined {
  return env.VIDEO_TRANSCRIPTS_ENABLED === "true" && env.TREG_API_KEY
    ? env.TREG_API_KEY
    : undefined;
}

const tikTokSchema = z.object({
  transcript: z.string().nullish(),
});

const instagramSchema = z.object({
  transcripts: z.array(z.object({ text: z.string().nullish() })).nullish(),
});

const youTubeSchema = z.object({
  transcript: z.array(z.object({ text: z.string().nullish() })).nullish(),
});

function joinParts(parts: { text?: string | null }[] | null | undefined) {
  return (parts ?? [])
    .map((part) => part.text?.trim() ?? "")
    .filter((text) => text !== "")
    .join(" ");
}

export function vttToText(vtt: string): string {
  const raw = vtt.split(/\r?\n/).map((line) => line.trim());
  const lines: string[] = [];
  raw.forEach((line, index) => {
    const cueId = /^\d+$/.test(line) && raw[index + 1]?.includes("-->");
    if (
      line === "" ||
      line === "WEBVTT" ||
      cueId ||
      line.includes("-->") ||
      lines[lines.length - 1] === line
    ) {
      return;
    }
    lines.push(line);
  });
  return lines.join(" ");
}

function providerPayload(body: unknown): unknown {
  return body !== null && typeof body === "object" && "output" in body
    ? body.output
    : body;
}

const providerErrorSchema = z.object({
  success: z.literal(false),
  error: z.string().nullish(),
});

function providerError(payload: unknown): string | undefined {
  const parsed = providerErrorSchema.safeParse(payload);
  return parsed.success && parsed.data.error !== "not_found"
    ? "provider_error"
    : undefined;
}

const SITES: Record<
  TranscriptSite,
  {
    path: string;
    monid?: MonidEndpoint;
    params: (url: string) => URLSearchParams;
    text: (payload: unknown) => string;
  }
> = {
  TikTok: {
    path: "scrapecreators.x.v1-tiktok-video-transcript",
    monid: "/free/tiktok/transcript",
    params: (url) => new URLSearchParams({ url, language: "en" }),
    text: (payload) => {
      const parsed = tikTokSchema.safeParse(payload);
      return parsed.success ? vttToText(parsed.data.transcript ?? "") : "";
    },
  },
  Instagram: {
    path: "scrapecreators.x.v2-instagram-media-transcript",
    params: (url) => new URLSearchParams({ url, cache_max_age: "7d" }),
    text: (payload) => {
      const parsed = instagramSchema.safeParse(payload);
      return parsed.success ? joinParts(parsed.data.transcripts) : "";
    },
  },
  YouTube: {
    path: "scrapecreators.x.v1-youtube-video-transcript",
    monid: "/free/youtube/transcript",
    params: (url) => new URLSearchParams({ url, cache_max_age: "7d" }),
    text: (payload) => {
      const parsed = youTubeSchema.safeParse(payload);
      return parsed.success ? joinParts(parsed.data.transcript) : "";
    },
  },
};

async function requestJson(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  cancel?: AbortSignal,
): Promise<ProviderReply> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      redirect: "error",
      signal: cancel
        ? AbortSignal.any([AbortSignal.timeout(timeoutMs), cancel])
        : AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const name =
      error !== null && typeof error === "object" && "name" in error
        ? String(error.name)
        : "unknown";
    return {
      status: "failed",
      errorCategory: name === "TimeoutError" ? "timeout" : "fetch_failed",
    };
  }
  if (response.status === 404) {
    return { status: "none" };
  }
  if (!response.ok) {
    return { status: "failed", errorCategory: `http_${response.status}` };
  }
  try {
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > MAX_RESPONSE_CHARS) {
      return { status: "failed", errorCategory: "too_large" };
    }
    const raw = await response.text();
    if (raw.length > MAX_RESPONSE_CHARS) {
      return { status: "failed", errorCategory: "too_large" };
    }
    return { status: "ok", payload: JSON.parse(raw) };
  } catch {
    return { status: "failed", errorCategory: "bad_response" };
  }
}

export async function callTreg(
  path: string,
  params: URLSearchParams,
  token: string,
  cancel?: AbortSignal,
): Promise<ProviderReply> {
  const reply = await requestJson(
    `${TREG_ORIGIN}/call/${path}?${params.toString()}`,
    { headers: { "X-Treg-Token": token, Accept: "application/json" } },
    TREG_TIMEOUT_MS,
    cancel,
  );
  if (reply.status !== "ok") {
    return reply;
  }
  const payload = providerPayload(reply.payload);
  const error = providerError(payload);
  return error === undefined
    ? { status: "ok", payload }
    : { status: "failed", errorCategory: error };
}

export async function fetchVideoTranscript(
  site: TranscriptSite,
  url: string,
  token: string,
  cancel?: AbortSignal,
): Promise<TranscriptResult> {
  const { path, params, text: decode } = SITES[site];
  const reply = await callTreg(path, params(url), token, cancel);
  if (reply.status !== "ok") {
    return reply;
  }
  const text = clipText(decode(reply.payload), MAX_TRANSCRIPT_CHARS);
  return text === "" ? { status: "none" } : { status: "ok", text };
}

type MonidEndpoint =
  | "/free/tiktok/video"
  | "/free/tiktok/transcript"
  | "/free/youtube/transcript";

const monidRunSchema = z.object({
  status: z.literal("COMPLETED"),
  output: z.object({ text: z.string().trim().min(1) }).loose(),
});

function monidKey(): string | undefined {
  return env.MONID_ENABLED === "true" && env.MONID_API_KEY
    ? env.MONID_API_KEY
    : undefined;
}

export function asksMonidForSpeech(site: TranscriptSite): boolean {
  return SITES[site].monid !== undefined && monidKey() !== undefined;
}

export async function readMonid(
  endpoint: MonidEndpoint,
  video: string,
  cancel?: AbortSignal,
) {
  const key = monidKey();
  if (key === undefined) {
    return undefined;
  }
  const reply = await requestJson(
    MONID_RUN_URL,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        provider: "sft",
        endpoint,
        input: { body: { video } },
      }),
    },
    MONID_TIMEOUT_MS,
    cancel,
  );
  const run =
    reply.status === "ok" ? monidRunSchema.safeParse(reply.payload) : undefined;
  logEvent("info", "monid_read", {
    endpoint,
    outcome:
      reply.status === "failed"
        ? reply.errorCategory
        : run?.success
          ? "text"
          : "no_text",
  });
  return run?.data?.output;
}

export async function fetchMonidTranscript(
  site: TranscriptSite,
  url: string,
  cancel?: AbortSignal,
): Promise<string | undefined> {
  const endpoint = SITES[site].monid;
  if (endpoint === undefined) {
    return undefined;
  }
  const output = await readMonid(endpoint, url, cancel);
  return output && clipText(output.text, MAX_TRANSCRIPT_CHARS);
}
