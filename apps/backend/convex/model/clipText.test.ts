import { expect, it } from "vitest";
import { clipText } from "./clipText";

it("drops an emoji the cut would split and keeps one that fits", () => {
  expect(clipText("ab🌉c", 3)).toBe("ab");
  expect(clipText("ab🌉c", 4)).toBe("ab🌉");
  expect(clipText("ab🌉c", 9)).toBe("ab🌉c");
  expect(clipText("", 3)).toBe("");
});
