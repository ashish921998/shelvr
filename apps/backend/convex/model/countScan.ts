import type { PaginationOptions, PaginationResult } from "convex/server";
import { type PropertyValidators, v, type VFloat64 } from "convex/values";
import type { QueryCtx } from "../_generated/server";

const DEFAULT_PAGE = 25;
const MAX_PAGE = 100;
const PAGE_BYTES = 4 * 1024 * 1024;
const READ_BUDGET = 8 * 1024 * 1024;
const QUERY_BUDGET = 3_000;

export type Severity = "blocks" | "investigate" | "info";

export type CounterTable = Record<string, Record<string, Severity>>;

export const readinessValidator = v.object({
  ready: v.boolean(),
  blocking: v.array(v.string()),
  missing: v.array(v.string()),
  investigate: v.array(v.string()),
});

export type Readiness = typeof readinessValidator.type;

export type ReadinessReport<T extends CounterTable> = {
  scanComplete: boolean;
} & Record<keyof T, Readonly<Partial<Record<string, number>>>>;

export function readinessOf<T extends CounterTable>(
  table: T,
  report: ReadinessReport<T>,
): Readiness {
  const counters = Object.entries(table).flatMap(([section, severities]) =>
    Object.entries(severities).map(([name, severity]) => ({
      name: `${section}.${name}`,
      severity,
      value: report[section]?.[name],
    })),
  );
  const required = counters.filter(({ severity }) => severity !== "info");
  const missing = required.filter(
    ({ value }) => typeof value !== "number" || !Number.isFinite(value),
  );
  const fired = (severity: Severity) =>
    required
      .filter((counter) => counter.severity === severity)
      .filter(({ value }) => typeof value === "number" && value !== 0)
      .map(({ name }) => name);
  const blocking = fired("blocks");
  return {
    ready: report.scanComplete && blocking.length === 0 && missing.length === 0,
    blocking,
    missing: missing.map(({ name }) => name),
    investigate: fired("investigate"),
  };
}

export type CountsOf<S extends Record<string, Severity>> = Record<
  keyof S,
  number
>;

export function zeroOf<S extends Record<string, Severity>>(
  severities: S,
): CountsOf<S> {
  return Object.fromEntries(
    Object.keys(severities).map((name) => [name, 0]),
  ) as CountsOf<S>;
}

export function countsValidatorOf<S extends Record<string, Severity>>(
  severities: S,
) {
  return v.object(
    Object.fromEntries(
      Object.keys(severities).map((name) => [name, v.number()]),
    ) as Record<keyof S, VFloat64<number>>,
  );
}

export function addInto<S extends Record<string, Severity>>(
  total: CountsOf<S>,
  part: CountsOf<S>,
): void {
  for (const name of Object.keys(part) as (keyof S)[])
    total[name] += part[name];
}

export function family<P extends string, K extends string>(
  prefix: P,
  severities: Record<K, Severity>,
): Record<`${P}${K}`, Severity> {
  return Object.fromEntries(
    Object.entries(severities).map(([key, severity]) => [
      `${prefix}${key}`,
      severity,
    ]),
  ) as Record<`${P}${K}`, Severity>;
}

export const cursorArgs = {
  cursor: v.union(v.string(), v.null()),
  pageSize: v.optional(v.number()),
};

export const scanArgs = {
  pageSize: v.optional(v.number()),
  maxPages: v.optional(v.number()),
};

export function pageSizeOf(pageSize: number | undefined): number {
  const size = pageSize ?? DEFAULT_PAGE;
  if (!Number.isInteger(size) || size < 1 || size > MAX_PAGE)
    throw new Error("pageSize must be an integer from 1 to 100");
  return size;
}

export function paging(
  cursor: string | null,
  pageSize: number | undefined,
): PaginationOptions {
  return {
    numItems: pageSizeOf(pageSize),
    cursor,
    maximumBytesRead: PAGE_BYTES,
  };
}

export const OVER_BUDGET = { kind: "overBudget" } as const;

export function pageResult<Fields extends PropertyValidators>(fields: Fields) {
  return v.union(
    v.object({
      kind: v.literal("page"),
      ...fields,
      isDone: v.boolean(),
      continueCursor: v.string(),
    }),
    v.object({ kind: v.literal("overBudget") }),
  );
}

export async function overBudget(ctx: QueryCtx): Promise<boolean> {
  const { bytesRead, databaseQueries } = await ctx.meta.getTransactionMetrics();
  return bytesRead.used > READ_BUDGET || databaseQueries.used > QUERY_BUDGET;
}

export type CountPage<S extends Record<string, Severity>> =
  | {
      kind: "page";
      counts: CountsOf<S>;
      isDone: boolean;
      continueCursor: string;
    }
  | typeof OVER_BUDGET;

export async function countPage<Row, S extends Record<string, Severity>>(
  ctx: QueryCtx,
  paginate: (options: PaginationOptions) => Promise<PaginationResult<Row>>,
  args: { cursor: string | null; pageSize?: number },
  counters: S,
  visit: (row: Row, counts: CountsOf<S>) => Promise<void> | void,
): Promise<CountPage<S>> {
  const { page, isDone, continueCursor } = await paginate(
    paging(args.cursor, args.pageSize),
  );
  const counts = zeroOf(counters);
  for (const row of page) {
    await visit(row, counts);
    if (await overBudget(ctx)) return OVER_BUDGET;
  }
  return { kind: "page", counts, isDone, continueCursor };
}

const SCAN_MS = 8 * 60 * 1000;
const GROW_AFTER = 20;

export const scanStopValidator = v.union(
  v.literal("limit"),
  v.literal("pages"),
  v.literal("time"),
  v.literal("error"),
);

export type ScanStop = typeof scanStopValidator.type;

export type Scan = {
  pages: number;
  maxPages: number;
  deadline: number;
  complete: boolean;
  stopped?: ScanStop;
};

export const startScan = (maxPages: number): Scan => ({
  pages: 0,
  maxPages,
  deadline: Date.now() + SCAN_MS,
  complete: true,
});

export const isLimitError = (error: unknown): boolean =>
  error instanceof Error &&
  /timed out|too many|too large|out of memory/i.test(error.message);

async function readOrStop<P>(
  read: () => Promise<P>,
): Promise<P | "limit" | "error"> {
  try {
    return await read();
  } catch (error) {
    return isLimitError(error) ? "limit" : "error";
  }
}

export async function scan<
  P extends { isDone: boolean; continueCursor: string },
>(
  state: Scan,
  pageSize: number,
  read: (
    cursor: string | null,
    pageSize: number,
  ) => Promise<(P & { kind: "page" }) | typeof OVER_BUDGET>,
  fold: (page: P) => void,
): Promise<void> {
  let cursor: string | null = null;
  let size = pageSize;
  let steady = 0;
  const stop = (reason: ScanStop) => {
    state.complete = false;
    state.stopped ??= reason;
  };
  while (state.pages < state.maxPages) {
    if (Date.now() >= state.deadline) return stop("time");
    const page = await readOrStop(() => read(cursor, size));
    state.pages++;
    if (page === "error") return stop("error");
    if (page === "limit" || page.kind === "overBudget") {
      if (size === 1) return stop("limit");
      size = Math.ceil(size / 2);
      steady = 0;
      continue;
    }
    fold(page);
    if (page.isDone) return;
    cursor = page.continueCursor;
    steady++;
    if (steady < GROW_AFTER) continue;
    size = Math.min(pageSize, size * 2);
    steady = 0;
  }
  stop("pages");
}

export async function scanCounts<S extends Record<string, Severity>>(
  state: Scan,
  pageSize: number,
  counters: S,
  read: (cursor: string | null, pageSize: number) => Promise<CountPage<S>>,
): Promise<CountsOf<S>> {
  const total = zeroOf(counters);
  await scan(state, pageSize, read, (page) => addInto(total, page.counts));
  return total;
}
