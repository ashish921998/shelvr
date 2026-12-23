import { getDocumentSize } from "convex/values";
import type { Id, TableNames } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { foldedSearchName } from "./placeName";

const CATALOG_TABLES = [
  "places",
  "placeProviderRefs",
  "placeFieldSources",
  "placeFieldExpirations",
  "placeMatchReviews",
  "placeDetails",
] as const satisfies readonly TableNames[];

const MAX_MERGED = 100;

type Row = Record<string, unknown> & { _id: string };
export type ShadowRow = { table: string; row: Row; otherNames?: string[] };

type Bound = {
  op: "eq" | "gt" | "gte" | "lt" | "lte";
  field: string;
  value: unknown;
};
type Reader = AsyncIterable<Row> & {
  take(count: number): Promise<Row[]>;
};
type Source = {
  withIndex(name: string, range: (q: unknown) => unknown): Reader;
  withSearchIndex(name: string, range: (q: unknown) => unknown): Reader;
};

const isVirtual = (id: unknown) => typeof id === "string" && id.startsWith("~");

const words = (text: unknown) =>
  typeof text === "string" ? text.toLowerCase().split(/\s+/) : [];

function within(row: Row, { op, field, value }: Bound): boolean {
  const held = row[field];
  if (op === "eq") return held === value;
  if (value === undefined && op === "gt") return held !== undefined;
  if (typeof held !== typeof value || held === undefined) return false;
  const [a, b] = [held as number, value as number];
  return { gt: a > b, gte: a >= b, lt: a < b, lte: a <= b }[op];
}

function recorded(range: (q: unknown) => unknown) {
  const bounds: Bound[] = [];
  let search: { field: string; terms: string[] } | undefined;
  const bound = (op: Bound["op"]) => (field: string, value: unknown) => {
    bounds.push({ op, field, value });
    return recorder;
  };
  const recorder = {
    eq: bound("eq"),
    gt: bound("gt"),
    gte: bound("gte"),
    lt: bound("lt"),
    lte: bound("lte"),
    search(field: string, text: string) {
      search = { field, terms: words(text) };
      return recorder;
    },
  };
  range(recorder);
  return { bounds, search };
}

export function shadowWrites(
  ctx: QueryCtx,
  { label, now, carried }: { label: string; now: number; carried: ShadowRow[] },
) {
  const rows = new Map(
    carried.map(({ table, row }) => [
      row._id,
      { table, row: row as Row | null },
    ]),
  );
  const cost = { writes: 0, insertedBytes: 0 };
  const touched = new Set<string>();

  const put = (table: string, id: string, row: Row | null) => {
    rows.set(id, { table, row });
    touched.add(id);
    cost.writes++;
  };

  const get = async (id: string): Promise<Row | null> => {
    const held = rows.get(id);
    if (held) return held.row;
    return isVirtual(id)
      ? null
      : ((await ctx.db.get(id as never)) as Row | null);
  };

  const tableOf = (id: string) => {
    const table =
      rows.get(id)?.table ??
      CATALOG_TABLES.find((name) => ctx.db.normalizeId(name, id) !== null);
    if (table === undefined) throw new Error("Unknown catalog row");
    return table;
  };

  const reader = (
    table: string,
    range: (q: unknown) => unknown,
    open: () => Reader,
  ): Reader => {
    const { bounds, search } = recorded(range);
    const held = [...rows.values()].filter((entry) => entry.table === table);
    const mine = held.flatMap(({ row }) =>
      row !== null &&
      bounds.every((bound) => within(row, bound)) &&
      (search === undefined ||
        words(row[search.field]).some((word) =>
          search.terms.some((term) => word.startsWith(term)),
        ))
        ? [row]
        : [],
    );
    const stored = !bounds.some(
      ({ op, value }) => op === "eq" && isVirtual(value),
    );
    const hidden = held.filter(
      ({ row }) => row === null || !isVirtual(row._id),
    );
    return {
      async take(count) {
        const found = stored ? await open().take(count + hidden.length) : [];
        return [...found.filter((row) => !rows.has(row._id)), ...mine].slice(
          0,
          count,
        );
      },
      async *[Symbol.asyncIterator]() {
        if (stored)
          for await (const row of open()) if (!rows.has(row._id)) yield row;
        yield* mine;
      },
    };
  };

  const complete = (source: Reader) => ({
    ...source,
    take: source.take,
    first: async () => (await source.take(1))[0] ?? null,
    unique: async () => {
      const found = await source.take(2);
      if (found.length > 1) throw new Error("More than one row");
      return found[0] ?? null;
    },
    [Symbol.asyncIterator]: source[Symbol.asyncIterator],
  });

  const query = (table: TableNames) => {
    const source = () => ctx.db.query(table) as unknown as Source;
    return {
      withIndex: (name: string, range: (q: unknown) => unknown) =>
        complete(reader(table, range, () => source().withIndex(name, range))),
      withSearchIndex: (name: string, range: (q: unknown) => unknown) =>
        complete(
          reader(table, range, () => source().withSearchIndex(name, range)),
        ),
    };
  };

  const otherNames = async (row: Row): Promise<string[]> => {
    if (isVirtual(row._id)) return [];
    const id = row._id as Id<"places">;
    const stored = await ctx.db.get(id);
    const merged = await ctx.db
      .query("places")
      .withIndex("by_merged_into", (q) => q.eq("mergedInto", id))
      .take(MAX_MERGED);
    const renamed = stored !== null && stored.name !== row.name ? [stored] : [];
    return [...renamed, ...merged].map(({ name }) => foldedSearchName(name));
  };

  const stripped = (row: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(row).filter(([, value]) => value !== undefined),
    );

  const db = {
    get,
    query,
    async insert(table: string, value: Record<string, unknown>) {
      const _id = `~${label}:${rows.size}`;
      const row = { ...stripped(value), _id, _creationTime: now };
      cost.insertedBytes += getDocumentSize(row as never);
      put(table, _id, row);
      return _id;
    },
    async patch(id: string, fields: Record<string, unknown>) {
      const row = await get(id);
      if (row === null) throw new Error("Update on nonexistent row");
      put(tableOf(id), id, stripped({ ...row, ...fields }) as Row);
    },
    async delete(id: string) {
      put(tableOf(id), id, null);
    },
  };

  return {
    ctx: {
      ...ctx,
      db,
      runMutation: async () => null,
    } as unknown as MutationCtx,
    cost,
    async changed(): Promise<ShadowRow[]> {
      const ids = new Set(touched);
      for (const id of touched) {
        const placeId = rows.get(id)?.row?.placeId;
        if (typeof placeId === "string") ids.add(placeId);
      }
      const changed: ShadowRow[] = [];
      for (const id of ids) {
        const row = await get(id);
        if (row === null) continue;
        const table = tableOf(id);
        const names = table === "places" ? await otherNames(row) : [];
        changed.push({
          table,
          row,
          ...(names.length > 0 ? { otherNames: names } : {}),
        });
      }
      return changed;
    },
  };
}
