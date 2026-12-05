import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "@convex": fileURLToPath(new URL("../backend/convex", import.meta.url)),
      "progressive-blur": fileURLToPath(
        new URL("./modules/progressive-blur", import.meta.url),
      ),
      "recent-saves-widget": fileURLToPath(
        new URL("./modules/recent-saves-widget", import.meta.url),
      ),
      "subject-lift": fileURLToPath(
        new URL("./modules/subject-lift", import.meta.url),
      ),
    },
  },
  test: {
    server: { deps: { inline: ["lucide-react-native"] } },
    setupFiles: ["./src/test.setup.ts"],
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      reportsDirectory: "./coverage",
      include: ["src/lib/**/*.ts", "src/lib/**/*.tsx"],
      exclude: ["**/*.test.ts"],
      thresholds: {
        statements: 60,
        branches: 55,
        functions: 60,
        lines: 60,
      },
    },
  },
});
