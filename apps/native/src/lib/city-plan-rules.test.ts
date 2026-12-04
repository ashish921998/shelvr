// @vitest-environment jsdom
import { writeFileSync } from "node:fs";
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { pairs, type DateStop } from "@convex/model/datePlan";
import vectors from "../../../ios/TestData/city-plan-rules.json";
import { visitedPinIds } from "@/lib/city-progress";
import { cityPinId, type CityPin } from "@/lib/city-pins";
import { useDatePlan } from "./date-plan";

const mocks = vi.hoisted(() => ({ make: vi.fn() }));
vi.mock("convex/react", () => ({ useAction: () => mocks.make }));
vi.mock("@convex/_generated/api", () => ({ api: { datePlans: {} } }));
vi.mock("@/lib/analytics", () => ({
  analytics: { capture: vi.fn(), captureError: vi.fn() },
}));
vi.mock("@/lib/i18n", () => ({ t: (key: string) => key }));
vi.mock("@/lib/pro-gate", () => ({
  useProGate: () => ({ denied: vi.fn(), passed: vi.fn() }),
}));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));

const stops: DateStop[] = vectors.date.stops.map((stop) => ({
  ...stop,
  slot: stop.slot === "first" ? "first" : "second",
  source: stop.source === "save" ? "save" : "suggested",
}));

it("keeps the Swift and Kotlin date swaps and visit stamps aligned with the Expo rules", async () => {
  mocks.make.mockResolvedValue({ ...vectors.date, stops });
  const { result } = renderHook(() => useDatePlan("Lisbon", "en"));
  await act(() => result.current.plan("classic"));
  const walk = vectors.taps.map((slot) => {
    act(() => result.current.swap(slot === "first" ? "first" : "second"));
    const state = result.current.state;
    return state.status === "ready" ? state.evening : null;
  });
  const pins: CityPin[] = vectors.stamps.pins.map((pin, index) => ({
    ...pin,
    kinds: [],
    number: index + 1,
  }));
  const visited = visitedPinIds(pins, vectors.stamps.visits);
  const expected = {
    walk,
    pairs: vectors.pairs.map(([a, b]) => pairs(stops[a]!, stops[b]!)),
    stamps: pins.flatMap((pin, index) =>
      visited.has(cityPinId(pin)) ? [index] : [],
    ),
  };
  if (process.env.SHELVR_RECORD_CITY_PLAN_RULES === "1") {
    writeFileSync(
      "../../apps/ios/TestData/city-plan-rules.json",
      JSON.stringify({ ...vectors, expected }, null, 2) + "\n",
    );
  } else {
    expect(expected).toEqual(vectors.expected);
  }
});
