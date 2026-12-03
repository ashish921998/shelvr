export const DECK_CYCLE_MS = 3200;
export const DECK_EASE = "cubic-bezier(0.14, 1, 0.34, 1)";
export const DECK_THROW_MS = 780;
export const DECK_SHIFT_MS = 620;

const DEPTH_STEP = 36;
const MAX_THROW = 370;
const THROW_SHARE_OF_VIEWPORT = 0.42;
const THROW_PAST = 70;
const THROW_SPEED = 0.55;

const SLOTS = [
  { tilt: 0, x: 0, y: 0 },
  { tilt: -4, x: -9, y: 7 },
  { tilt: 3.5, x: 11, y: 10 },
  { tilt: -2, x: -5, y: 17 },
  { tilt: 5.5, x: 6, y: 13 },
];

export type ThrowDirection = -1 | 1;

export function slotTransform(slot: number) {
  const { tilt, x, y } = SLOTS[slot % SLOTS.length];
  return `translate3d(${x}px, ${y}px, ${-DEPTH_STEP * slot}px) rotate(${tilt}deg)`;
}

export function slotLayer(slot: number) {
  return 60 - slot * 10;
}

export function throwDistance(viewportWidth: number) {
  return Math.min(MAX_THROW, viewportWidth * THROW_SHARE_OF_VIEWPORT);
}

export function throwTransform(direction: ThrowDirection, distance: number) {
  return `translate3d(${direction * distance}px, -21px, -225px) rotateY(${direction * 33}deg) rotate(${direction * 9}deg)`;
}

const round = (value: number) => Math.round(value * 100) / 100 || 0;

export function dragTransform(dx: number) {
  const pull = Math.abs(dx);
  return `translate3d(${round(dx)}px, ${round(-pull * 0.04)}px, ${round(-pull * 0.3)}px) rotateY(${round(dx * 0.07)}deg) rotate(${round(dx * 0.022)}deg)`;
}

export function shouldThrow(dx: number, velocity: number) {
  return Math.abs(dx) > THROW_PAST || Math.abs(velocity) > THROW_SPEED;
}

export function sendTopToBack(order: readonly number[]) {
  return [...order.slice(1), order[0]];
}

export function slotOf(order: readonly number[], card: number) {
  return order.indexOf(card);
}
