import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const backendRequire = createRequire(
  new URL("../apps/backend/package.json", import.meta.url),
);

function atLeast(version, minimum) {
  const parts = version.split(".").map(Number);
  for (let i = 0; i < minimum.length; i += 1) {
    if (parts[i] !== minimum[i]) return parts[i] > minimum[i];
  }
  return true;
}

test("the application's HTTP client includes the content-encoding fix", () => {
  const { version } = backendRequire("undici/package.json");
  assert.ok(atLeast(version, [7, 30, 1]), "Upgrade Undici to 7.30.1 or newer.");
});
