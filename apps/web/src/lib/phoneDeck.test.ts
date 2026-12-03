import { describe, expect, it } from "vitest";

import {
  dragTransform,
  sendTopToBack,
  shouldThrow,
  slotLayer,
  slotOf,
  slotTransform,
  throwDistance,
  throwTransform,
} from "./phoneDeck";

describe("phone deck", () => {
  it("keeps the front phone square and steps each one behind it deeper", () => {
    expect(slotTransform(0)).toBe("translate3d(0px, 0px, 0px) rotate(0deg)");
    expect(slotTransform(1)).toBe(
      "translate3d(-9px, 7px, -36px) rotate(-4deg)",
    );
    expect(slotTransform(3)).toBe(
      "translate3d(-5px, 17px, -108px) rotate(-2deg)",
    );
  });

  it("stacks the front phone above the rest", () => {
    const layers = [0, 1, 2, 3].map(slotLayer);
    expect(layers).toEqual([60, 50, 40, 30]);
  });

  it("sends the front phone to the back and moves the others up one", () => {
    expect(sendTopToBack([0, 1, 2, 3])).toEqual([1, 2, 3, 0]);
    expect(sendTopToBack([2, 3, 0, 1])).toEqual([3, 0, 1, 2]);
    expect(slotOf([3, 0, 1, 2], 0)).toBe(1);
  });

  it("throws no further than the viewport allows", () => {
    expect(throwDistance(1440)).toBe(370);
    expect(throwDistance(390)).toBeCloseTo(163.8);
  });

  it("swings a thrown phone away on the side it was thrown", () => {
    expect(throwTransform(-1, 300)).toBe(
      "translate3d(-300px, -21px, -225px) rotateY(-33deg) rotate(-9deg)",
    );
    expect(throwTransform(1, 300)).toBe(
      "translate3d(300px, -21px, -225px) rotateY(33deg) rotate(9deg)",
    );
  });

  it("tilts a dragged phone toward the drag", () => {
    expect(dragTransform(100)).toBe(
      "translate3d(100px, -4px, -30px) rotateY(7deg) rotate(2.2deg)",
    );
    expect(dragTransform(-33.333)).toBe(
      "translate3d(-33.33px, -1.33px, -10px) rotateY(-2.33deg) rotate(-0.73deg)",
    );
    expect(dragTransform(0)).toBe(
      "translate3d(0px, 0px, 0px) rotateY(0deg) rotate(0deg)",
    );
  });

  it("throws after a long drag or a quick flick, and springs back otherwise", () => {
    expect(shouldThrow(-80, 0)).toBe(true);
    expect(shouldThrow(20, 0.9)).toBe(true);
    expect(shouldThrow(40, 0.2)).toBe(false);
  });
});
