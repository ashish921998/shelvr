"use client";

import { useEffect, useRef, useState } from "react";

import { DECK_SCREENS } from "@/lib/appScreens";
import {
  DECK_CYCLE_MS,
  DECK_EASE,
  DECK_SHIFT_MS,
  DECK_THROW_MS,
  dragTransform,
  sendTopToBack,
  shouldThrow,
  slotLayer,
  slotTransform,
  throwDistance,
  throwTransform,
  type ThrowDirection,
} from "@/lib/phoneDeck";
import styles from "./Landing.module.css";
import PhoneScreen from "./PhoneScreen";

type Deck = {
  cards: HTMLElement[];
  order: number[];
  busy: boolean;
  lastDirection: ThrowDirection;
  reduce: boolean;
  timers: number[];
  onTop: (card: number) => void;
};

type Drag = {
  id: number;
  x: number;
  t: number;
  dx: number;
  vx: number;
  moved: boolean;
};

const RAISED = slotLayer(0) + 10;
const SWAP_AT = 0.42;

function settle(deck: Deck) {
  deck.order.forEach((card, slot) => {
    const el = deck.cards[card];
    el.style.transform = slotTransform(slot);
    el.style.zIndex = String(slotLayer(slot));
  });
}

function restack(deck: Deck) {
  deck.order.forEach((card, slot) => {
    deck.cards[card].style.zIndex = String(slotLayer(slot));
  });
}

function shiftToSlots(deck: Deck, cards: number[], firstSlot: number) {
  cards.forEach((card, i) => {
    const el = deck.cards[card];
    const to = slotTransform(firstSlot + i);
    el.animate([{ transform: el.style.transform }, { transform: to }], {
      duration: DECK_SHIFT_MS,
      delay: 90,
      easing: DECK_EASE,
      fill: "backwards",
    });
    el.style.transform = to;
  });
}

function fly(
  deck: Deck,
  el: HTMLElement,
  to: string,
  direction: ThrowDirection,
) {
  const from = el.style.transform || slotTransform(0);
  const away = throwTransform(direction, throwDistance(window.innerWidth));
  const flight = el.animate(
    [
      {
        transform: from,
        offset: 0,
        easing: "cubic-bezier(0.25, 0.6, 0.35, 1)",
      },
      {
        transform: away,
        offset: SWAP_AT,
        easing: "cubic-bezier(0.45, 0, 0.15, 1)",
      },
      { transform: to, offset: 1 },
    ],
    { duration: DECK_THROW_MS },
  );
  el.style.transform = to;
  deck.timers.push(
    window.setTimeout(() => restack(deck), DECK_THROW_MS * SWAP_AT),
  );
  deck.busy = true;
  flight.finished
    .catch(() => undefined)
    .then(() => {
      deck.busy = false;
      settle(deck);
    });
}

function nextDirection(deck: Deck, direction?: ThrowDirection) {
  if (direction) return direction;
  deck.lastDirection = deck.lastDirection === 1 ? -1 : 1;
  return deck.lastDirection;
}

function advance(deck: Deck, direction?: ThrowDirection) {
  if (deck.busy) return;
  const thrown = deck.order[0];
  deck.order = sendTopToBack(deck.order);
  deck.onTop(deck.order[0]);
  if (deck.reduce) {
    settle(deck);
    return;
  }
  shiftToSlots(deck, deck.order.slice(0, -1), 0);
  const el = deck.cards[thrown];
  el.style.zIndex = String(RAISED);
  fly(
    deck,
    el,
    slotTransform(deck.order.length - 1),
    nextDirection(deck, direction),
  );
}

function retreat(deck: Deck, direction: ThrowDirection) {
  if (deck.busy) return;
  const returning = deck.order[deck.order.length - 1];
  deck.order = [returning, ...deck.order.slice(0, -1)];
  deck.onTop(returning);
  if (deck.reduce) {
    settle(deck);
    return;
  }
  shiftToSlots(deck, deck.order.slice(1), 1);
  fly(deck, deck.cards[returning], slotTransform(0), direction);
}

function springBack(deck: Deck) {
  const el = deck.cards[deck.order[0]];
  el.animate(
    [{ transform: el.style.transform }, { transform: slotTransform(0) }],
    {
      duration: 520,
      easing: DECK_EASE,
    },
  );
  settle(deck);
}

function release(deck: Deck, drag: Drag) {
  if (!drag.moved) advance(deck);
  else if (shouldThrow(drag.dx, drag.vx)) advance(deck, drag.dx < 0 ? -1 : 1);
  else if (!deck.reduce) springBack(deck);
}

function followDrag(
  root: HTMLElement,
  deck: Deck,
  onDragging: (dragging: boolean) => void,
) {
  let drag: Drag | null = null;
  const down = (event: PointerEvent) => {
    if (deck.busy || event.button > 0) return;
    drag = {
      id: event.pointerId,
      x: event.clientX,
      t: performance.now(),
      dx: 0,
      vx: 0,
      moved: false,
    };
    onDragging(true);
  };
  const move = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x;
    const now = performance.now();
    drag = {
      ...drag,
      dx,
      vx: (dx - drag.dx) / Math.max(1, now - drag.t),
      t: now,
    };
    if (!drag.moved && Math.abs(dx) > 6) {
      drag.moved = true;
      root.setPointerCapture(event.pointerId);
    }
    if (!drag.moved || deck.reduce) return;
    const el = deck.cards[deck.order[0]];
    el.style.zIndex = String(RAISED);
    el.style.transform = dragTransform(dx);
  };
  const up = () => {
    const ended = drag;
    drag = null;
    if (ended) release(deck, ended);
    onDragging(false);
  };
  const cancel = () => {
    if (!drag) return;
    drag = null;
    settle(deck);
    onDragging(false);
  };
  root.addEventListener("pointerdown", down);
  root.addEventListener("pointermove", move);
  root.addEventListener("pointerup", up);
  root.addEventListener("pointercancel", cancel);
  return () => {
    root.removeEventListener("pointerdown", down);
    root.removeEventListener("pointermove", move);
    root.removeEventListener("pointerup", up);
    root.removeEventListener("pointercancel", cancel);
  };
}

function startDeck(
  root: HTMLElement,
  cards: HTMLElement[],
  onTop: (card: number) => void,
  onTakeOver: () => void,
) {
  const deck: Deck = {
    cards,
    order: cards.map((_, i) => i),
    busy: false,
    lastDirection: 1,
    reduce: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    timers: [],
    onTop,
  };
  const pause = {
    timer: 0,
    stopped: deck.reduce,
    hovering: false,
    focused: false,
    dragging: false,
    onScreen: true,
  };
  const schedule = () => {
    window.clearTimeout(pause.timer);
    const held =
      pause.stopped || pause.hovering || pause.focused || pause.dragging;
    if (held || !pause.onScreen || document.hidden) return;
    pause.timer = window.setTimeout(() => {
      advance(deck);
      schedule();
    }, DECK_CYCLE_MS);
  };
  const takeOver = () => {
    pause.stopped = true;
    onTakeOver();
  };
  const step = (move: () => void) => {
    takeOver();
    move();
    schedule();
  };
  const hover = (hovering: boolean) => (event: PointerEvent) => {
    if (event.pointerType !== "mouse") return;
    pause.hovering = hovering;
    schedule();
  };
  const enter = hover(true);
  const leave = hover(false);
  const focus = (focused: boolean) => () => {
    pause.focused = focused;
    schedule();
  };
  const focusIn = focus(true);
  const focusOut = focus(false);
  const keys = (event: KeyboardEvent) => {
    if (event.key === "ArrowRight") step(() => advance(deck, -1));
    else if (event.key === "ArrowLeft") step(() => retreat(deck, -1));
    else return;
    event.preventDefault();
  };
  const seen = new IntersectionObserver(([entry]) => {
    pause.onScreen = entry.isIntersecting;
    schedule();
  });
  seen.observe(root);
  const stopDrag = followDrag(root, deck, (dragging) => {
    if (dragging) takeOver();
    pause.dragging = dragging;
    schedule();
  });
  root.addEventListener("pointerenter", enter);
  root.addEventListener("pointerleave", leave);
  root.addEventListener("focusin", focusIn);
  root.addEventListener("focusout", focusOut);
  root.addEventListener("keydown", keys);
  document.addEventListener("visibilitychange", schedule);
  schedule();
  return {
    next: () => step(() => advance(deck, -1)),
    previous: () => step(() => retreat(deck, -1)),
    stop: () => {
      window.clearTimeout(pause.timer);
      deck.timers.forEach((timer) => window.clearTimeout(timer));
      seen.disconnect();
      stopDrag();
      root.removeEventListener("pointerenter", enter);
      root.removeEventListener("pointerleave", leave);
      root.removeEventListener("focusin", focusIn);
      root.removeEventListener("focusout", focusOut);
      root.removeEventListener("keydown", keys);
      document.removeEventListener("visibilitychange", schedule);
      cards.forEach((card) =>
        card.getAnimations?.().forEach((a) => a.cancel()),
      );
    },
  };
}

const CHEVRON = {
  previous: "M10 3 5 8l5 5",
  next: "m6 3 5 5-5 5",
};

export default function PhoneDeck() {
  const rootRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<HTMLDivElement[]>([]);
  const controls = useRef({
    next: () => undefined,
    previous: () => undefined,
  } as {
    next: () => void;
    previous: () => void;
  });
  const [top, setTop] = useState(0);
  const [steered, setSteered] = useState(false);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const deck = startDeck(root, cardRefs.current, setTop, () =>
      setSteered(true),
    );
    controls.current = deck;
    return deck.stop;
  }, []);

  return (
    <div className={styles.deckWrap}>
      <div
        ref={rootRef}
        className={styles.deck}
        tabIndex={0}
        role="group"
        aria-roledescription="carousel"
        aria-label="Shelvr on iPhone. Use the arrow keys for the next screen."
      >
        {DECK_SCREENS.map(({ screen }, i) => (
          <div
            key={screen}
            ref={(el) => {
              if (el) cardRefs.current[i] = el;
            }}
            className={styles.card}
            style={{ transform: slotTransform(i), zIndex: slotLayer(i) }}
            aria-hidden={i !== top}
          >
            <PhoneScreen
              screen={screen}
              first={i === 0}
              sizes="(max-width: 820px) 58vw, 300px"
            />
          </div>
        ))}
      </div>
      <div className={styles.deckNav}>
        {(["previous", "next"] as const).map((way) => (
          <button
            key={way}
            type="button"
            className={styles.deckButton}
            aria-label={way === "next" ? "Next screen" : "Previous screen"}
            onClick={() => controls.current[way]()}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d={CHEVRON[way]} />
            </svg>
          </button>
        ))}
        <p
          className={styles.deckCaption}
          aria-live={steered ? "polite" : "off"}
        >
          <span key={top}>{DECK_SCREENS[top].caption}</span>
        </p>
      </div>
      <span className={styles.deckDots} aria-hidden="true">
        {DECK_SCREENS.map(({ screen }, i) => (
          <i key={screen} data-on={i === top} />
        ))}
      </span>
    </div>
  );
}
