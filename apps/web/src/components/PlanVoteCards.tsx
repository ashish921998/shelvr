"use client";

import { CheckIcon, XMarkIcon } from "@heroicons/react/24/outline";
import Image from "next/image";
import { useState } from "react";

import type { PlanSharePlace } from "@/lib/planShare";

export type Choice = "pick" | "pass";

const covers = [
  "bg-[#38574b]",
  "bg-[#784632]",
  "bg-[#364c68]",
  "bg-[#665036]",
  "bg-[#654356]",
];

function Cover({ place, index }: { place: PlanSharePlace; index: number }) {
  const [failed, setFailed] = useState(false);
  if (!place.imageUrl || failed) {
    return (
      <div
        aria-hidden="true"
        className={`absolute inset-0 overflow-hidden ${covers[index % covers.length]}`}
      >
        <span
          aria-hidden="true"
          className="absolute -top-10 left-3 -rotate-12 font-display text-[10rem] leading-none text-white/20"
        >
          {Array.from(place.name)[0]}
        </span>
        <svg
          viewBox="0 0 180 140"
          className="absolute -top-6 -right-3 w-48 fill-none stroke-white/20"
        >
          <circle cx="116" cy="64" r="42" strokeWidth="2" />
          <circle cx="116" cy="64" r="36" strokeDasharray="3 3" />
          {[52, 62, 72].map((y) => (
            <path
              key={y}
              d={`M0 ${y} q14 -8 28 0 t28 0 t28 0 t28 0 t28 0 t28 0`}
            />
          ))}
        </svg>
      </div>
    );
  }
  return (
    <Image
      unoptimized
      loading={index < 3 ? "eager" : "lazy"}
      fill
      alt=""
      src={place.imageUrl}
      onError={() => setFailed(true)}
      className="object-cover"
    />
  );
}

function VoteButton({
  place,
  answer,
  active,
  onChoose,
}: {
  place: PlanSharePlace;
  answer: Choice;
  active: boolean;
  onChoose: (key: string, choice: Choice) => void;
}) {
  const yes = answer === "pick";
  const Icon = yes ? CheckIcon : XMarkIcon;
  const selected = yes
    ? "bg-ember text-dark ring-2 ring-dark ring-offset-2 ring-offset-ember"
    : "bg-dark text-cream ring-2 ring-cream";
  return (
    <button
      type="button"
      aria-label={`${yes ? "Yes to" : "Not"} ${place.name}`}
      aria-pressed={active}
      onClick={() => onChoose(place.key, answer)}
      className={`grid size-12 scroll-mb-28 shrink-0 touch-manipulation cursor-pointer place-items-center rounded-full shadow-md transition motion-safe:active:scale-90 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white ${active ? selected : "bg-cream text-ink hover:bg-ember-soft"}`}
    >
      <Icon aria-hidden="true" className="size-6 stroke-[2.5]" />
    </button>
  );
}

export default function PlanVoteCards({
  places,
  choices,
  onChoose,
}: {
  places: PlanSharePlace[];
  choices: Record<string, Choice>;
  onChoose: (key: string, choice: Choice) => void;
}) {
  return (
    <div role="region" aria-label="Shortlist" className="grid gap-3">
      {places.map((place, index) => (
        <section
          key={place.key}
          aria-label={place.name}
          className="relative isolate flex min-h-[clamp(8rem,19.8svh,12rem)] flex-wrap items-end justify-between gap-3 overflow-hidden rounded-[22px] bg-dark-3 p-4 text-white"
        >
          <Cover key={place.imageUrl} place={place} index={index} />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-linear-to-t from-black/90 via-black/50 to-black/5"
          />
          <div className="relative min-w-[min(100%,8rem)] flex-1 pt-9 [overflow-wrap:anywhere] [text-shadow:0_1px_5px_#0009]">
            <h2 className="text-[1.32rem] leading-[1.1] font-bold tracking-tight">
              {place.name}
            </h2>
            {place.area && (
              <p className="mt-1 text-sm font-semibold">{place.area}</p>
            )}
            {place.why && <p className="mt-1 text-sm">{place.why}</p>}
          </div>
          <div className="relative ml-auto flex gap-3">
            {(["pass", "pick"] as const).map((answer) => (
              <VoteButton
                key={answer}
                place={place}
                answer={answer}
                active={choices[place.key] === answer}
                onChoose={onChoose}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
