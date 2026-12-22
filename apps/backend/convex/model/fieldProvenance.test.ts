import { describe, expect, it } from "vitest";

import {
  acceptsValue,
  auditProvenance,
  decide,
  expirationPlan,
  type FieldObservation,
  type FieldValue,
  type ProvenanceSource,
  type ProvenanceView,
} from "./fieldProvenance";

const AUTOMATED = [
  "official",
  "overture",
  "foursquare",
  "community",
  "ai_draft",
  "apple",
] as const satisfies readonly ProvenanceSource[];

const base = {
  name: "Cafe",
  lat: 1,
  lng: 2,
  city: "Lisbon",
} as Record<string, FieldValue | undefined>;

function owned(
  source: ProvenanceSource,
  extra: Partial<ProvenanceView> = {},
): ProvenanceView {
  return { source, observedAt: 10, summary: "kept", ...extra };
}

function observation(
  source: ProvenanceSource,
  field: string,
  values: FieldObservation["values"],
  extra: Partial<FieldObservation> = {},
): FieldObservation {
  return { source, field, values, observedAt: 11, ...extra };
}

describe("decide", () => {
  it.each(AUTOMATED)("keeps an editorial lock against %s", (source) => {
    const result = decide(
      observation(source, "identity", { name: "Other" }),
      owned("editor", { locked: true }),
      base,
      false,
    );
    expect(result.kind).toBe("refuse");
    if (result.kind === "refuse")
      expect(["locked", "provider_policy", "weaker_source"]).toContain(
        result.reason,
      );
  });

  it("lets an editor replace a locked value and keep the lock", () => {
    const result = decide(
      observation("editor", "identity", { name: "New" }, { observedAt: 12 }),
      owned("editor", { locked: true }),
      base,
      false,
    );
    expect(result).toMatchObject({
      kind: "apply",
      locked: true,
      patch: { name: "New" },
    });
  });

  it("lets an official source replace open data and not the reverse", () => {
    expect(
      decide(
        observation("official", "address", {
          city: "Lisbon",
          address: "1 Rua",
        }),
        owned("overture"),
        { ...base, address: "Old" },
        false,
      ),
    ).toMatchObject({ kind: "apply", patch: { address: "1 Rua" } });
    expect(
      decide(
        observation("official", "address", { postalCode: "1100" }),
        owned("overture"),
        { ...base, address: "Old" },
        false,
      ),
    ).toMatchObject({ kind: "refuse", reason: "partial_group" });
    const weaker = decide(
      observation("overture", "address", { address: "2 Rua" }),
      owned("official"),
      { ...base, address: "1 Rua" },
      false,
    );
    expect(weaker).toMatchObject({ kind: "refuse", reason: "weaker_source" });
  });

  it("opens a conflict for overture and foursquare disagreement", () => {
    expect(
      decide(
        observation("foursquare", "identity", { name: "Other" }),
        owned("overture"),
        base,
        false,
      ).kind,
    ).toBe("conflict");
    expect(
      decide(
        observation("foursquare", "identity", { name: "Cafe" }),
        owned("overture"),
        base,
        false,
      ).kind,
    ).toBe("unchanged");
  });

  it("refreshes a newer observation and refuses an older one", () => {
    expect(
      decide(
        observation(
          "overture",
          "identity",
          { name: "New" },
          { observedAt: 12 },
        ),
        owned("overture"),
        base,
        false,
      ),
    ).toMatchObject({ kind: "apply", patch: { name: "New" } });
    expect(
      decide(
        observation("overture", "identity", { name: "Old" }, { observedAt: 9 }),
        owned("overture"),
        base,
        false,
      ),
    ).toMatchObject({ kind: "refuse", reason: "stale_observation" });
  });

  it("is idempotent for the same observation", () => {
    const existing = owned("overture", {
      observedAt: 11,
      summary: 'identity: name="Cafe"',
    });
    expect(
      decide(
        observation(
          "overture",
          "identity",
          { name: "Cafe" },
          { observedAt: 11 },
        ),
        existing,
        base,
        false,
      ).kind,
    ).toBe("unchanged");
  });

  it("does not let an empty higher-priority observation take the source", () => {
    const result = decide(
      observation("official", "address", {}),
      owned("overture"),
      { city: "Lisbon", address: "1 Rua" },
      false,
    );
    expect(result.kind).toBe("unchanged");
  });

  it("does not erase a missing value or an unknown boolean", () => {
    const stored = { ...base, address: "1 Rua", brandKey: "cafe" };
    const missing = decide(
      observation("official", "address", { neighborhood: "Alfama" }),
      owned("official"),
      stored,
      false,
    );
    expect(missing).toMatchObject({
      kind: "apply",
      patch: { neighborhood: "Alfama" },
    });
    if (missing.kind === "apply")
      expect(missing.patch).not.toHaveProperty("address");
    const unknown = decide(
      observation("editor", "attributes", { features: "unknown" }),
      null,
      {},
      false,
    );
    expect(unknown.kind).toBe("unchanged");
  });

  it("lets only an editor clear an optional field", () => {
    const stored = { ...base, brandKey: "cafe" };
    const ignored = decide(
      observation("overture", "identity", { brandKey: null }),
      owned("overture"),
      stored,
      false,
    );
    expect(ignored.kind === "apply" ? ignored.patch : {}).not.toHaveProperty(
      "brandKey",
    );
    expect(
      decide(
        observation("editor", "identity", { brandKey: null }),
        owned("editor", { locked: true }),
        stored,
        false,
      ),
    ).toMatchObject({ kind: "apply", patch: { brandKey: null } });
    expect(
      decide(
        observation("editor", "identity", { name: null }),
        owned("editor", { locked: true }),
        stored,
        false,
      ),
    ).toMatchObject({ kind: "refuse", reason: "clear_required" });
  });

  it("keeps an AI suggestion off public fields", () => {
    const draft = decide(
      observation("ai_draft", "attributes", {}, { draft: ["romantic"] }),
      null,
      base,
      false,
    );
    expect(draft).toMatchObject({ kind: "draft", draft: ["romantic"] });
    expect(
      decide(
        observation(
          "ai_draft",
          "identity",
          { name: "Guess" },
          { draft: ["romantic"] },
        ),
        null,
        base,
        false,
      ),
    ).toMatchObject({ kind: "refuse", reason: "unattributed" });
  });

  it("refuses Apple storage and a retired reference", () => {
    expect(
      decide(
        observation("apple", "point", { lat: 3, lng: 4 }),
        null,
        {},
        false,
      ),
    ).toMatchObject({ kind: "refuse", reason: "provider_policy" });
    expect(
      decide(
        observation(
          "overture",
          "identity",
          { name: "New" },
          {
            authority: { state: "retired" },
          },
        ),
        owned("overture"),
        base,
        false,
      ),
    ).toMatchObject({ kind: "refuse", reason: "retired_reference" });
  });

  it("does not guess a source for a populated legacy group", () => {
    expect(
      decide(
        observation("overture", "identity", { name: "Other" }),
        null,
        base,
        false,
      ),
    ).toMatchObject({ kind: "refuse", reason: "unattributed" });
    expect(
      decide(
        observation("overture", "price", { priceLevel: 2 }),
        null,
        base,
        false,
      ),
    ).toMatchObject({ kind: "apply", patch: { priceLevel: 2 } });
  });

  it("lets only an editor or a higher-ranked source change a value while a conflict is open", () => {
    expect(
      decide(
        observation("official", "identity", { name: "Official" }),
        owned("overture"),
        base,
        true,
      ),
    ).toMatchObject({ kind: "apply", patch: { name: "Official" } });
    expect(
      decide(
        observation("overture", "identity", { name: "Newer" }),
        owned("overture"),
        base,
        true,
      ),
    ).toMatchObject({ kind: "refuse", reason: "pending_conflict" });
    expect(
      decide(
        observation("editor", "identity", { name: "Chosen" }),
        owned("overture"),
        base,
        true,
      ),
    ).toMatchObject({ kind: "apply", patch: { name: "Chosen" }, locked: true });
  });

  it("does not let an identity update describe the point", () => {
    const result = decide(
      observation("editor", "identity", { name: "New", lat: 9 } as never),
      null,
      base,
      false,
    );
    expect(result).toMatchObject({ kind: "apply", patch: { name: "New" } });
    if (result.kind === "apply") expect(result.patch).not.toHaveProperty("lat");
  });
});

describe("expirationPlan", () => {
  it("skips identity and point and clears only optional address fields", () => {
    expect(expirationPlan("point")).toEqual({ kind: "skip_disabled" });
    expect(expirationPlan("identity")).toEqual({ kind: "skip_disabled" });
    expect(expirationPlan("address")).toEqual({
      kind: "clear",
      keys: [
        "address",
        "neighborhood",
        "region",
        "countryCode",
        "postalCode",
        "timezone",
      ],
    });
  });
});

describe("auditProvenance", () => {
  it("reports duplicate, orphan, unlocked editor, and provider rows", () => {
    expect(
      auditProvenance({
        placeIds: ["p"],
        provenance: [
          { placeId: "p", field: "identity", source: "editor", locked: true },
          { placeId: "p", field: "identity", source: "editor", locked: true },
          { placeId: "gone", field: "point", source: "apple", locked: false },
          { placeId: "p", field: "type", source: "overture", locked: true },
        ],
        conflicts: [
          {
            placeId: "p",
            field: "hours",
            proposedSource: "foursquare",
            status: "open",
          },
          {
            placeId: "p",
            field: "hours",
            proposedSource: "foursquare",
            status: "open",
          },
        ],
        publicDraftSources: ["ai_draft"],
      }),
    ).toEqual([
      "duplicate_provenance",
      "orphan_provenance",
      "provider_provenance",
      "locked_not_editor",
      "duplicate_open_conflict",
      "ai_public",
    ]);
  });
});

describe("acceptsValue", () => {
  it("checks the kind of each place field and keeps required fields set", () => {
    expect(acceptsValue("name", "Cafe")).toBe(true);
    expect(acceptsValue("name", undefined)).toBe(false);
    expect(acceptsValue("lat", "38.7")).toBe(false);
    expect(acceptsValue("priceLevel", undefined)).toBe(true);
    expect(acceptsValue("features", ["wifi"])).toBe(true);
    expect(acceptsValue("features", "wifi")).toBe(false);
    expect(acceptsValue("unknown", "x")).toBe(false);
  });
});
