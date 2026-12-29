"use client";

import { ChangeEvent, FormEvent, useMemo, useRef, useState } from "react";

import type { OracleInputProps } from "@/lib/oracle";
import {
  libraryStats,
  oracleRows,
  parseLibraryExport,
} from "@/lib/oracleLibrary";

import { FieldHint, SubmitButton, fieldClass } from "./OracleFields";

const MAX_EXPORT_BYTES = 5 * 1024 * 1024;

export default function LibraryInput({ busy, onSubmit }: OracleInputProps) {
  const [blob, setBlob] = useState("");
  const [status, setStatus] = useState<
    "ready" | "reading" | "tooLarge" | "failed"
  >("ready");
  const generation = useRef(0);
  const entries = useMemo(() => parseLibraryExport(blob), [blob]);
  const canSubmit = !busy && status === "ready" && entries.length > 0;

  function take(text: string, bytes: number) {
    const over = bytes > MAX_EXPORT_BYTES;
    setStatus(over ? "tooLarge" : "ready");
    setBlob(over ? "" : text);
  }

  function edit(text: string) {
    generation.current += 1;
    take(text, new TextEncoder().encode(text).byteLength);
  }

  async function pickFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = "";
    const request = ++generation.current;
    if (file.size > MAX_EXPORT_BYTES) {
      take("", file.size);
      return;
    }
    setStatus("reading");
    try {
      const text = await file.text();
      if (request === generation.current) take(text, file.size);
    } catch {
      if (request === generation.current) setStatus("failed");
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    onSubmit({
      kind: "library",
      rows: oracleRows(entries),
      stats: libraryStats(entries),
    });
  }

  return (
    <form onSubmit={submit}>
      <label className="block">
        <span className="sr-only">Your bookmarks or saved-posts export</span>
        <textarea
          value={blob}
          disabled={busy}
          rows={6}
          spellCheck={false}
          placeholder="Paste a bookmarks .html export, Instagram’s saved_posts.json, or one link per line"
          onChange={(event) => edit(event.target.value)}
          className={`${fieldClass} py-3 font-mono text-sm`}
        />
      </label>
      <label className="mt-3 inline-flex min-h-11 cursor-pointer items-center text-sm font-semibold text-muted underline decoration-line-strong underline-offset-4 transition hover:text-ember-deep">
        Or choose the export file
        <input
          type="file"
          accept=".html,.htm,.json,.txt,text/html,application/json,text/plain"
          disabled={busy}
          onChange={pickFile}
          className="sr-only"
        />
      </label>
      {status === "reading" ? (
        <FieldHint>Reading your file…</FieldHint>
      ) : status === "failed" ? (
        <FieldHint tone="alert">
          Couldn’t read that file. Try another one or paste its contents.
        </FieldHint>
      ) : status === "tooLarge" ? (
        <FieldHint tone="alert">
          That export is over 5 MB. Try a smaller one, or paste part of it.
        </FieldHint>
      ) : blob.trim() === "" ? (
        <FieldHint>
          Chrome, Safari, and Firefox all export bookmarks as HTML. It is read
          in your browser; the oracle sees the totals and a sample of 40 saves.
        </FieldHint>
      ) : entries.length === 0 ? (
        <FieldHint tone="alert">No links in there. Check the export?</FieldHint>
      ) : (
        <FieldHint>
          Found {entries.length.toLocaleString("en-US")} saves.
        </FieldHint>
      )}
      <SubmitButton busy={busy} disabled={!canSubmit}>
        Get the damage report
      </SubmitButton>
    </form>
  );
}
