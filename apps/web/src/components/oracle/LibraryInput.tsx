"use client";

import { FormEvent, useMemo, useState } from "react";

import type { OracleInputProps } from "@/lib/oracle";
import {
  libraryStats,
  oracleRows,
  parseLibraryExport,
} from "@/lib/oracleLibrary";

import { FieldHint, SubmitButton, fieldClass } from "./OracleFields";

const MAX_EXPORT_BYTES = 5 * 1024 * 1024;
const READ_ERRORS = {
  failed: "Couldn’t read that file. Try another one or paste its contents.",
  tooLarge: "That export is over 5 MB. Try a smaller one, or paste part of it.",
};

type Draft = {
  blob: string;
  status: "ready" | "reading" | keyof typeof READ_ERRORS;
};

export default function LibraryInput({ busy, onSubmit }: OracleInputProps) {
  const [{ blob, status }, setDraft] = useState<Draft>({
    blob: "",
    status: "ready",
  });
  const entries = useMemo(() => parseLibraryExport(blob), [blob]);
  const canSubmit = !busy && status === "ready" && entries.length > 0;

  async function read(input: string | File) {
    const pasted = typeof input === "string";
    const bytes = pasted
      ? new TextEncoder().encode(input).byteLength
      : input.size;
    if (bytes > MAX_EXPORT_BYTES) {
      setDraft({ blob: "", status: "tooLarge" });
      return;
    }
    if (pasted) {
      setDraft({ blob: input, status: "ready" });
      return;
    }

    const pending: Draft = { blob, status: "reading" };
    setDraft(pending);
    let result: Draft;
    try {
      result = { blob: await input.text(), status: "ready" };
    } catch {
      result = { blob, status: "failed" };
    }
    setDraft((current) => (current === pending ? result : current));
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

  function hint() {
    if (status === "reading") return <FieldHint>Reading your file…</FieldHint>;
    if (status !== "ready")
      return <FieldHint tone="alert">{READ_ERRORS[status]}</FieldHint>;
    if (!blob.trim())
      return (
        <FieldHint>
          Chrome, Safari, and Firefox all export bookmarks as HTML. It is read
          in your browser; the oracle sees the totals and a sample of 40 saves.
        </FieldHint>
      );
    if (!entries.length)
      return (
        <FieldHint tone="alert">No links in there. Check the export?</FieldHint>
      );
    return (
      <FieldHint>
        Found {entries.length.toLocaleString("en-US")} saves.
      </FieldHint>
    );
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
          onChange={(event) => read(event.target.value)}
          className={`${fieldClass} py-3 font-mono text-sm`}
        />
      </label>
      <label className="mt-3 inline-flex min-h-11 cursor-pointer items-center text-sm font-semibold text-muted underline decoration-line-strong underline-offset-4 transition hover:text-ember-deep">
        Or choose the export file
        <input
          type="file"
          accept=".html,.htm,.json,.txt,text/html,application/json,text/plain"
          disabled={busy}
          onChange={({ currentTarget }) => {
            const file = currentTarget.files?.[0];
            currentTarget.value = "";
            if (file) void read(file);
          }}
          className="sr-only"
        />
      </label>
      {hint()}
      <SubmitButton busy={busy} disabled={!canSubmit}>
        Get the damage report
      </SubmitButton>
    </form>
  );
}
