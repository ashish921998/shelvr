import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const isCI = !/^(?:0|false|no|off)?$/i.test(process.env.CI?.trim() ?? "");

export default defineConfig({
  resolve: {
    alias: {
      "@convex": fileURLToPath(new URL("./convex", import.meta.url)),
    },
  },
  test: {
    maxWorkers: isCI ? undefined : Math.min(3, availableParallelism()),
    silent: isCI ? "passed-only" : undefined,
    setupFiles: ["./vitest.setup.ts"],
    include: ["convex/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      reportsDirectory: "./coverage",
      include: ["convex/**/*.ts"],
      exclude: [
        "**/*.test.ts",
        "convex/**/*.grid.ts",
        "convex/_generated/**",
        "convex/test.setup.ts",
      ],
      thresholds: {
        statements: 60,
        branches: 55,
        functions: 60,
        lines: 60,
      },
    },
  },
});
