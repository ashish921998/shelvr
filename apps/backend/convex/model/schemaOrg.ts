import { stableJson } from "./stableJson";

export type SchemaNode = Record<string, unknown>;

const MAX_NODES = 2_000;
const MAX_DEPTH = 20;
const SCHEMA_CONTEXT = /^https?:\/\/schema\.org\/?$/;
const SCHEMA_PREFIX = /^(?:https?:\/\/schema\.org\/|schema:)/;

export const isNode = (value: unknown): value is SchemaNode =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const list = (value: unknown): unknown[] =>
  value === undefined || value === null
    ? []
    : Array.isArray(value)
      ? value
      : [value];

export const localName = (value: unknown): string | undefined =>
  typeof value === "string" ? value.replace(SCHEMA_PREFIX, "") : undefined;

export const hasType = (node: SchemaNode, types: ReadonlySet<string>) =>
  list(node["@type"]).some((type) => types.has(localName(type) ?? ""));

const isSchemaName = (value: unknown) =>
  typeof value === "string" && SCHEMA_CONTEXT.test(value);

function isSchemaOrg(context: unknown): boolean {
  const parts = list(context);
  return (
    parts.some((part) => isSchemaName(isNode(part) ? part["@vocab"] : part)) &&
    parts.every((part) =>
      isNode(part)
        ? Object.entries(part).every(([key, value]) =>
            key === "@vocab"
              ? isSchemaName(value)
              : key === "@language" && typeof value === "string",
          )
        : isSchemaName(part),
    )
  );
}

function isSplit(nodes: readonly SchemaNode[], pageUrl: string): boolean {
  const defined = new Map<string, string>();
  return nodes.some((node) => {
    const { "@id": id, "@type": _type, "@context": _context, ...said } = node;
    if (id === undefined || Object.keys(said).length === 0) return false;
    if (typeof id !== "string") return true;
    const key = URL.canParse(id, pageUrl) ? new URL(id, pageUrl).href : id;
    const definition = stableJson(said);
    const known = defined.get(key);
    defined.set(key, definition);
    return known !== undefined && known !== definition;
  });
}

function repeatsKey(json: string): boolean {
  const objects: Set<string>[] = [];
  for (const [token, text, colon] of json.matchAll(
    /("[^"\\]*(?:\\.[^"\\]*)*")\s*(:)?|[{}]/g,
  )) {
    if (token === "{") objects.push(new Set());
    else if (token === "}") objects.pop();
    else if (colon !== undefined) {
      const key = JSON.parse(text) as string;
      const keys = objects.at(-1);
      if (keys?.has(key)) return true;
      keys?.add(key);
    }
  }
  return false;
}

export function readNodes(
  blocks: readonly string[],
  pageUrl: string,
): SchemaNode[] | null {
  const nodes: SchemaNode[] = [];
  const visit = (value: unknown, depth: number): boolean => {
    if (depth > MAX_DEPTH) return false;
    if (Array.isArray(value))
      return value.every((entry) => visit(entry, depth + 1));
    if (!isNode(value)) return true;
    if (nodes.length === MAX_NODES) return false;
    if (value["@context"] !== undefined && !isSchemaOrg(value["@context"]))
      return false;
    nodes.push(value);
    return Object.entries(value).every(
      ([key, entry]) => key === "@context" || visit(entry, depth + 1),
    );
  };
  for (const block of blocks) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(block);
      if (repeatsKey(block)) return null;
    } catch {
      return null;
    }
    const roots = list(parsed);
    if (!roots.every((root) => isNode(root) && isSchemaOrg(root["@context"])))
      return null;
    if (!visit(roots, 0)) return null;
  }
  return isSplit(nodes, pageUrl) ? null : nodes;
}
