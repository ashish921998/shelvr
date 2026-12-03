import { describe, expect, it } from "vitest";

import { GET } from "./route";

describe("assetlinks.json", () => {
  it("lets the production Android app handle Shelvr links", async () => {
    const response = GET();
    expect(response.headers.get("content-type")).toContain("application/json");
    const [statement] = await response.json();
    expect(statement.relation).toEqual([
      "delegate_permission/common.handle_all_urls",
    ]);
    expect(statement.target.package_name).toBe("app.shelvr.save");
    expect(statement.target.sha256_cert_fingerprints).toHaveLength(4);
    expect(new Set(statement.target.sha256_cert_fingerprints).size).toBe(4);
    for (const fingerprint of statement.target.sha256_cert_fingerprints) {
      expect(fingerprint).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    }
  });
});
