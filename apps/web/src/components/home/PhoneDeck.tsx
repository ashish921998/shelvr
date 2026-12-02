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
  flight: number;
  lastDirection: ThrowDirection;
  reduce: boolean;
  timers: number[];
  onTop: (card: number) => void;
};

type Drag = {
  id: number;
  x: number;
  y: number;
  t: number;
  dx: number;
  dy: number;
  vx: number;
  moved: boolean;
};

const RAISED = slotLayer(0) + 10;
const SWAP_AT = 0.42;
const TAP_SLOP = 6;
const STILL_MS = 100;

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

function hurry(deck: Deck) {
  deck.cards.forEach((card) =>
    card.getAnimations?.().forEach((animation) => animation.finish()),
  );
  if (!deck.busy) return;
  deck.timers.forEach((timer) => window.clearTimeout(timer));
  deck.timers = [];
  deck.flight += 1;
  deck.busy = false;
  settle(deck);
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
  const swap = window.setTimeout(() => {
    deck.timers = deck.timers.filter((timer) => timer !== swap);
    restack(deck);
  }, DECK_THROW_MS * SWAP_AT);
  deck.timers.push(swap);
  deck.busy = true;
  deck.flight += 1;
  const id = deck.flight;
  flight.finished
    .catch(() => undefined)
    .then(() => {
      if (id !== deck.flight) return;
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
  hurry(deck);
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
  hurry(deck);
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
  if (!drag.moved) {
    if (Math.abs(drag.dy) > TAP_SLOP) return false;
    advance(deck);
    return true;
  }
  const speed = performance.now() - drag.t > STILL_MS ? 0 : drag.vx;
  if (shouldThrow(drag.dx, speed)) {
    advance(deck, drag.dx < 0 ? -1 : 1);
    return true;
  }
  if (deck.reduce) settle(deck);
  else springBack(deck);
  return false;
}

function capture(root: HTMLElement, pointerId: number) {
  try {
    root.setPointerCapture(pointerId);
  } catch {
    return;
  }
}

function followDrag(
  root: HTMLElement,
  deck: Deck,
  hold: (held: boolean) => void,
  onStep: () => void,
) {
  let drag: Drag | null = null;
  const letGo = () => {
    if (!drag) return;
    drag = null;
    settle(deck);
    hold(false);
  };
  const down = (event: PointerEvent) => {
    if (drag) {
      letGo();
      return;
    }
    if (deck.busy || event.button > 0) return;
    drag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      t: performance.now(),
      dx: 0,
      dy: 0,
      vx: 0,
      moved: false,
    };
    capture(root, event.pointerId);
    hold(true);
  };
  const move = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.id) return;
    if (event.pointerType === "mouse" && event.buttons === 0) {
      letGo();
      return;
    }
    const dx = event.clientX - drag.x;
    const now = performance.now();
    drag = {
      ...drag,
      dx,
      dy: event.clientY - drag.y,
      vx: (dx - drag.dx) / Math.max(1, now - drag.t),
      t: now,
    };
    if (
      !drag.moved &&
      Math.abs(dx) > TAP_SLOP &&
      Math.abs(dx) > Math.abs(drag.dy)
    ) {
      drag.moved = true;
      onStep();
    }
    if (!drag.moved || deck.reduce) return;
    const el = deck.cards[deck.order[0]];
    el.style.zIndex = String(RAISED);
    el.style.transform = dragTransform(dx);
  };
  const up = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.id) return;
    const ended = drag;
    drag = null;
    if (release(deck, ended)) onStep();
    hold(false);
  };
  const events = [
    ["pointerdown", down],
    ["pointermove", move],
    ["pointerup", up],
    ["pointercancel", letGo],
    ["lostpointercapture", letGo],
  ] as const;
  events.forEach(([type, listener]) => root.addEventListener(type, listener));
  return () =>
    events.forEach(([type, listener]) =>
      root.removeEventListener(type, listener),
    );
}

function startDeck(
  root: HTMLElement,
  wrap: HTMLElement,
  cards: HTMLElement[],
  onTop: (card: number) => void,
  onTakeOver: () => void,
) {
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const deck: Deck = {
    cards,
    order: cards.map((_, i) => i),
    busy: false,
    flight: 0,
    lastDirection: 1,
    reduce: motion.matches,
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
  const calm = () => {
    deck.reduce = motion.matches;
    if (!deck.reduce) return;
    hurry(deck);
    pause.stopped = true;
    schedule();
  };
  const keys = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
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
  const stopDrag = followDrag(
    root,
    deck,
    (held) => {
      pause.dragging = held;
      schedule();
    },
    takeOver,
  );
  wrap.addEventListener("pointerenter", enter);
  wrap.addEventListener("pointerleave", leave);
  wrap.addEventListener("focusin", focusIn);
  wrap.addEventListener("focusout", focusOut);
  root.addEventListener("keydown", keys);
  document.addEventListener("visibilitychange", schedule);
  motion.addEventListener("change", calm);
  schedule();
  return {
    next: () => step(() => advance(deck, -1)),
    previous: () => step(() => retreat(deck, -1)),
    stop: () => {
      window.clearTimeout(pause.timer);
      deck.timers.forEach((timer) => window.clearTimeout(timer));
      seen.disconnect();
      stopDrag();
      wrap.removeEventListener("pointerenter", enter);
      wrap.removeEventListener("pointerleave", leave);
      wrap.removeEventListener("focusin", focusIn);
      wrap.removeEventListener("focusout", focusOut);
      root.removeEventListener("keydown", keys);
      document.removeEventListener("visibilitychange", schedule);
      motion.removeEventListener("change", calm);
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
  const wrapRef = useRef<HTMLDivElement>(null);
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
    const wrap = wrapRef.current;
    if (!root || !wrap) return;
    const deck = startDeck(root, wrap, cardRefs.current, setTop, () =>
      setSteered(true),
    );
    controls.current = deck;
    return deck.stop;
  }, []);

  return (
    <div ref={wrapRef} className={styles.deckWrap}>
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
              loading="eager"
              priority={i === 0}
              sizes="(max-width: 365px) 212px, (max-width: 517px) 58vw, 300px"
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
