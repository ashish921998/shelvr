import { afterEach, describe, expect, it, vi } from "vitest";
import { scan, startScan } from "./countScan";

const TIMED_OUT = new Error(
  "Function execution timed out (maximum duration: 1s)",
);

afterEach(() => vi.useRealTimers());

function rowsOf(total: number, fails: (from: number, size: number) => unknown) {
  const reads: [number, number][] = [];
  const seen: number[] = [];
  const read = async (cursor: string | null, size: number) => {
    const from = Number(cursor ?? 0);
    reads.push([from, size]);
    const error = fails(from, size);
    if (error) throw error;
    const to = Math.min(from + size, total);
    const rows = Array.from({ length: to - from }, (_, i) => from + i);
    return {
      kind: "page" as const,
      rows,
      isDone: to === total,
      continueCursor: String(to),
    };
  };
  const run = async (pageSize: number, maxPages = 1000) => {
    const state = startScan(maxPages);
    await scan(state, pageSize, read, ({ rows }) => {
      seen.push(...rows);
    });
    return state;
  };
  return { reads, seen, run };
}

const all = (total: number) => Array.from({ length: total }, (_, i) => i);

describe("a scan that runs out of time", () => {
  it("reads smaller pages from the same place and misses nothing", async () => {
    const { reads, seen, run } = rowsOf(
      130,
      (from, size) => from >= 50 && from < 60 && size > 3 && TIMED_OUT,
    );
    const state = await run(50);
    expect(state).toMatchObject({ complete: true, pages: reads.length });
    expect(state.stopped).toBeUndefined();
    expect(seen).toEqual(all(130));
    expect(reads.slice(0, 7)).toEqual([
      [0, 50],
      [50, 50],
      [50, 25],
      [50, 13],
      [50, 7],
      [50, 4],
      [50, 2],
    ]);
  });

  it("goes back to larger pages after the slow part", async () => {
    const { reads, seen, run } = rowsOf(
      2000,
      (from, size) => from < 10 && size > 1 && TIMED_OUT,
    );
    expect((await run(100)).complete).toBe(true);
    expect(seen).toEqual(all(2000));
    expect(reads.at(-1)?.[1]).toBeGreaterThan(20);
    expect(reads.length).toBeLessThan(150);
  });

  it.each([
    ["one row alone is too slow", TIMED_OUT, "limit", 6],
    ["a read fails for another reason", new Error("Synthetic"), "error", 2],
  ])("stops as incomplete when %s", async (_name, error, stopped, pages) => {
    const { seen, run } = rowsOf(90, (from) => from >= 10 && error);
    expect(await run(10)).toMatchObject({ complete: false, stopped, pages });
    expect(seen).toEqual(all(10));
  });

  it("counts every attempt against the page limit", async () => {
    const { reads, run } = rowsOf(90, (_from, size) => size > 5 && TIMED_OUT);
    expect(await run(20, 4)).toMatchObject({
      complete: false,
      stopped: "pages",
      pages: 4,
    });
    expect(reads).toHaveLength(4);
  });

  it("stops as incomplete before the action itself runs out of time", async () => {
    vi.useFakeTimers();
    const { run } = rowsOf(90, () => {
      vi.advanceTimersByTime(3 * 60_000);
    });
    expect(await run(10)).toMatchObject({
      complete: false,
      stopped: "time",
      pages: 3,
    });
  });
});
