export function approximateDocBytes(doc: unknown): number {
  return new TextEncoder().encode(JSON.stringify(doc)).length;
}

export async function takeWithinBytes<Row>(
  rows: AsyncIterable<Row> | Iterable<Row>,
  {
    maxRows,
    maxBytes,
    sizeOf = approximateDocBytes,
  }: { maxRows: number; maxBytes: number; sizeOf?: (row: Row) => number },
): Promise<{ rows: Row[]; bytes: number; isCut: boolean }> {
  const taken: Row[] = [];
  let bytes = 0;
  const isFull = () => taken.length >= maxRows || bytes >= maxBytes;
  if (isFull()) return { rows: taken, bytes, isCut: true };
  for await (const row of rows) {
    taken.push(row);
    bytes += sizeOf(row);
    if (isFull()) break;
  }
  return { rows: taken, bytes, isCut: isFull() };
}
