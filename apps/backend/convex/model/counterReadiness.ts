import { v, type VFloat64 } from "convex/values";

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
