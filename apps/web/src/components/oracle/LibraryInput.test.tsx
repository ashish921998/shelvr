// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import LibraryInput from "./LibraryInput";

const container = document.createElement("div");
const onSubmit = vi.fn();
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  onSubmit.mockClear();
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(<LibraryInput busy={false} onSubmit={onSubmit} />));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function paste(value: string) {
  const field = container.querySelector("textarea")!;
  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  )!.set!;
  act(() => {
    setter.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function pick(size = 30) {
  const input = container.querySelector("input")!;
  const read = Promise.withResolvers<string>();
  Object.defineProperty(input, "files", {
    configurable: true,
    value: [{ size, text: () => read.promise }],
  });
  act(() => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  return read;
}

function submit() {
  act(() => container.querySelector("form")!.requestSubmit());
}

it("submits pasted links even when a previous file finishes later", async () => {
  const read = pick();
  paste("https://pasted.test");
  await act(async () => read.resolve("https://previous.test"));
  expect(container.querySelector("textarea")!.value).toBe(
    "https://pasted.test",
  );
  submit();
  expect(onSubmit.mock.calls[0][0].rows).toMatchObject([
    { domain: "pasted.test" },
  ]);
});

it("blocks old entries until the latest file finishes", async () => {
  paste("https://pasted.test");
  const first = pick();
  const second = pick();
  await act(async () => first.resolve("https://first.test"));
  submit();
  expect(onSubmit).not.toHaveBeenCalled();
  expect(container.querySelector("button")!.disabled).toBe(true);
  await act(async () => second.resolve("https://second.test"));
  submit();
  expect(onSubmit.mock.calls[0][0].rows).toMatchObject([
    { domain: "second.test" },
  ]);
});

it("keeps a newer size warning when a previous file finishes", async () => {
  const first = pick();
  pick(6 * 1024 * 1024);
  await act(async () => first.resolve("https://first.test"));
  expect(container.textContent).toContain("over 5 MB");
  expect(container.querySelector("button")!.disabled).toBe(true);
});

it("only reports a read failure for the active file and allows a later edit", async () => {
  paste("https://old.test");
  const first = pick();
  const second = pick();
  await act(async () => first.reject(new Error("unreadable")));
  expect(container.querySelector('[role="alert"]')).toBeNull();
  await act(async () => second.reject(new Error("unreadable")));
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  expect(container.querySelector("textarea")!.value).toBe("https://old.test");
  submit();
  expect(onSubmit).not.toHaveBeenCalled();
  paste("https://pasted.test");
  expect(container.querySelector('[role="alert"]')).toBeNull();
  submit();
  expect(onSubmit).toHaveBeenCalledOnce();
});
