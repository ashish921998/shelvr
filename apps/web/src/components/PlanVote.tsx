"use client";

import { useEffect, useRef, useState } from "react";

import PlanVoteCards, { type Choice } from "@/components/PlanVoteCards";
import { captureWebAnalyticsEvent } from "@/lib/analytics";
import { useBrowserValue } from "@/lib/browserValue";
import type { PlanSharePlace } from "@/lib/planShare";

type Choices = Record<string, Choice>;
type Status = "idle" | "saving" | "saved" | "error";

const VOTER_KEY = "shelvr.planVoter";
const VOTE_SETTLE_MS = 600;
const NAME_SETTLE_MS = 800;

function ballot(
  token: string,
  voterId: string,
  choices: Choices,
  revision: number,
  name: string | undefined,
): string {
  const keys = Object.keys(choices);
  return JSON.stringify({
    token,
    voterId,
    picks: keys.filter((key) => choices[key] === "pick"),
    passes: keys.filter((key) => choices[key] === "pass"),
    revision,
    ...(name === undefined ? {} : { name: name.trim() }),
  });
}

async function postVote(body: string, token: string, revision: number) {
  const response = await fetch("/api/plan-vote", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
    keepalive: true,
  });
  if (
    [400, 404, 409].includes(response.status) &&
    storedBallot(pendingKey(token))?.revision === revision
  ) {
    forgetQuietly(pendingKey(token));
  }
  return response;
}

function voteNote(status: Status, who: string, message?: string) {
  if (status === "error")
    return message ?? "Couldn't save your vote. Try again.";
  if (status === "saving") return "Saving…";
  const note = `${who} will see your picks in the app.`;
  return status === "saved" ? `Saved. ${note}` : note;
}

function storeQuietly(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

function forgetQuietly(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {}
}

function load(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : undefined;
  } catch {
    return undefined;
  }
}

function isChoices(value: unknown): value is Choices {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const savedKey = (token: string) => `shelvr.planVote.${token}`;
const pendingKey = (token: string) => `shelvr.planVotePending.${token}`;
const nameKey = (token: string) => `shelvr.planVoterName.${token}`;

function storedName(token: string): string | undefined {
  const value = load(nameKey(token));
  return typeof value === "string" ? value : undefined;
}

type Ballot = { choices: Choices; revision: number };

function storedBallot(key: string): Ballot | undefined {
  const value = load(key);
  if (!isChoices(value)) return undefined;
  const { choices, revision } = value as Partial<Ballot>;
  if (isChoices(choices) && typeof revision === "number") {
    return { choices, revision };
  }
  return { choices: value, revision: 0 };
}

function storeIfNewer(key: string, ballot: Ballot) {
  const current = storedBallot(key);
  if (current && current.revision > ballot.revision) return;
  storeQuietly(key, ballot);
}

function newestChoices(
  own: Ballot,
  stored: readonly (Ballot | undefined)[],
): Choices {
  let newest = own;
  for (const ballot of stored) {
    if (ballot && ballot.revision > newest.revision) newest = ballot;
  }
  return newest.choices;
}

function nextRevision(last: { current: number }): number {
  last.current = Math.max(Date.now(), last.current + 1);
  return last.current;
}

function voterId(): string {
  try {
    const existing = window.localStorage.getItem(VOTER_KEY);
    if (existing) return existing;
    const id = window.crypto.randomUUID();
    window.localStorage.setItem(VOTER_KEY, id);
    return id;
  } catch {
    return window.crypto.randomUUID();
  }
}

export default function PlanVote({
  token,
  places,
  senderName,
}: {
  token: string;
  places: PlanSharePlace[];
  senderName?: string;
}) {
  const [choices, setChoices] = useState<Choices>({});
  const [status, setStatus] = useState<Status>("idle");
  const [message, setMessage] = useState<string>();
  const voter = useRef<string | undefined>(undefined);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const lastRevision = useRef(0);

  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pending = useRef<Ballot | undefined>(undefined);
  const queued = useRef<Ballot | undefined>(undefined);
  const sentOnLeave = useRef(0);
  const remembered = useBrowserValue(() => storedName(token), undefined);
  const [typed, setTyped] = useState<string>();
  const nameRef = useRef<string | undefined>(undefined);
  const named = useRef(false);
  useEffect(() => {
    nameRef.current = typed ?? remembered;
  });

  const send = (
    next: Choices,
    revision: number,
    name: string | undefined,
    immediate = false,
  ) => {
    voter.current ??= voterId();
    const body = ballot(token, voter.current, next, revision, name);
    storeIfNewer(pendingKey(token), { choices: next, revision });
    const transmit = async () => {
      try {
        const response = await postVote(body, token, revision);
        if (response.ok) {
          storeIfNewer(savedKey(token), { choices: next, revision });
          if ((storedBallot(pendingKey(token))?.revision ?? 0) <= revision) {
            forgetQuietly(pendingKey(token));
          }
          if (revision === lastRevision.current) {
            setStatus("saved");
            setMessage(undefined);
          }
          return;
        }
        const reply = (await response.json().catch(() => ({}))) as {
          message?: string;
        };
        if (revision !== lastRevision.current) return;
        setStatus("error");
        setMessage(reply.message);
      } catch {
        if (revision !== lastRevision.current) return;
        setStatus("error");
        setMessage(undefined);
      }
    };
    if (immediate) {
      void transmit();
      return;
    }
    queued.current = { choices: next, revision };
    queue.current = queue.current.then(() => {
      if (revision <= sentOnLeave.current) return;
      if (queued.current?.revision === revision) queued.current = undefined;
      return transmit();
    });
  };
  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  });

  useEffect(() => {
    const saved = storedBallot(savedKey(token));
    const left = storedBallot(pendingKey(token));
    const resend =
      left && left.revision > (saved?.revision ?? -1) ? left : undefined;
    lastRevision.current = Math.max(
      lastRevision.current,
      saved?.revision ?? 0,
      left?.revision ?? 0,
    );
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setChoices(resend?.choices ?? saved?.choices ?? {});
    if (resend) {
      setStatus("saving");
      sendRef.current(resend.choices, resend.revision, storedName(token));
    } else if (saved) {
      setStatus("saved");
    }
  }, [token]);

  useEffect(() => {
    const leave = (event?: PageTransitionEvent) => {
      clearTimeout(timer.current);
      const next = pending.current ?? queued.current;
      pending.current = undefined;
      queued.current = undefined;
      if (!next) return;
      sentOnLeave.current = Math.max(sentOnLeave.current, next.revision);
      if (event?.persisted) {
        sendRef.current(next.choices, next.revision, nameRef.current, true);
        return;
      }
      voter.current ??= voterId();
      storeIfNewer(pendingKey(token), next);
      const body = ballot(
        token,
        voter.current,
        next.choices,
        next.revision,
        nameRef.current,
      );
      void postVote(body, token, next.revision).catch(() => undefined);
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [token]);

  const choose = (key: string, choice: Choice) => {
    const next = { ...choices };
    if (next[key] === choice) delete next[key];
    else next[key] = choice;
    setChoices(next);
    setStatus("saving");
    clearTimeout(timer.current);
    const revision = nextRevision(lastRevision);
    pending.current = { choices: next, revision };
    timer.current = setTimeout(() => {
      pending.current = undefined;
      send(next, revision, nameRef.current);
    }, VOTE_SETTLE_MS);
  };

  const onName = (value: string) => {
    const stored = [
      storedBallot(savedKey(token)),
      storedBallot(pendingKey(token)),
    ];
    const current = newestChoices(
      pending.current ?? { choices, revision: lastRevision.current },
      stored,
    );
    if (current !== (pending.current?.choices ?? choices)) setChoices(current);
    const withVotes = Object.keys(current).length > 0;
    setTyped(value);
    nameRef.current = value;
    storeQuietly(nameKey(token), value);
    if (!named.current && value.trim() !== "") {
      named.current = true;
      captureWebAnalyticsEvent("plan_vote_named", { with_votes: withVotes });
    }
    if (!withVotes) return;
    lastRevision.current = Math.max(
      lastRevision.current,
      ...stored.map((ballot) => ballot?.revision ?? 0),
    );
    clearTimeout(timer.current);
    const revision = nextRevision(lastRevision);
    pending.current = { choices: current, revision };
    setStatus("saving");
    timer.current = setTimeout(() => {
      pending.current = undefined;
      send(current, revision, nameRef.current);
    }, NAME_SETTLE_MS);
  };

  const flushName = () => {
    const next = pending.current;
    if (!next) return;
    clearTimeout(timer.current);
    pending.current = undefined;
    send(next.choices, next.revision, nameRef.current);
  };

  const yes = places.filter((place) => choices[place.key] === "pick").length;
  const passes = places.filter((place) => choices[place.key] === "pass").length;
  return (
    <div>
      <PlanVoteCards places={places} choices={choices} onChoose={choose} />
      <div className="mt-5">
        <label
          htmlFor="plan-voter-name"
          className="text-sm font-semibold text-dark-text"
        >
          Your first name (optional)
        </label>
        <input
          id="plan-voter-name"
          aria-describedby="plan-voter-name-help"
          value={typed ?? remembered ?? ""}
          onChange={(event) => onName(event.target.value)}
          onBlur={flushName}
          placeholder="First name"
          autoComplete="given-name"
          autoCapitalize="words"
          maxLength={40}
          className="mt-1.5 h-12 w-full scroll-mb-28 rounded-xl border border-dark-plank-2 bg-dark-2 px-3.5 text-base font-medium text-dark-text outline-none placeholder:text-muted-soft focus:border-ember"
        />
        <p
          id="plan-voter-name-help"
          className="mt-1 text-sm text-line-strong [overflow-wrap:anywhere]"
        >
          Shown to {senderName ?? "them"} next to your votes.
        </p>
      </div>
      <div
        role="status"
        aria-atomic="true"
        className="sticky bottom-0 z-10 -mx-4 mt-4 border-t border-white/15 bg-dark/95 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] text-center backdrop-blur-md sm:-mx-6"
      >
        <p className="text-base font-bold tabular-nums">
          <span className="text-ember-light">{yes} yes</span>
          <span className="mx-2 text-dark-muted">·</span>
          {passes} {passes === 1 ? "pass" : "passes"}
        </p>
        <p
          className={`mt-0.5 text-sm [overflow-wrap:anywhere] ${status === "error" ? "text-ember-light" : "text-line-strong"}`}
        >
          {voteNote(status, senderName ?? "They", message)}
        </p>
      </div>
    </div>
  );
}
