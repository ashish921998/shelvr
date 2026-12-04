const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");
const checkFile = require("eslint-plugin-check-file");

const HAPTICS_IMPORT = {
  name: "expo-haptics",
  message:
    "Use haptics from @/lib/haptics: selection, impact or success. It keeps one feel across the app and a failed haptic can never fail an action. See Haptics in docs/architecture/design-system.md.",
};

const CONVEX_TEST_IMPORT = {
  name: "convex-test",
  importNames: ["convexTest"],
  allowTypeImports: true,
  message:
    "Build the harness with newConvexTest() from @convex/test.setup. It registers the rate-limiter component, without which any mutation that calls rateLimiter.limit fails.",
};

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ["dist/*"],
  },
  {
    files: ["**/*.{ts,tsx}"],
    ignores: ["modules/**"],
    plugins: { "check-file": checkFile },
    rules: {
      "check-file/filename-naming-convention": [
        "error",
        { "src/!(app)/**/*.{ts,tsx}": "KEBAB_CASE" },
        { ignoreMiddleExtensions: true },
      ],
      "@typescript-eslint/naming-convention": [
        "error",
        {
          selector: "variable",
          format: ["camelCase", "UPPER_CASE", "PascalCase"],
          leadingUnderscore: "allow",
        },
        {
          selector: "function",
          format: ["camelCase", "PascalCase"],
          leadingUnderscore: "allow",
        },
        {
          selector: "parameter",
          format: ["camelCase"],
          leadingUnderscore: "allow",
        },
        {
          selector: "method",
          format: ["camelCase"],
          leadingUnderscore: "allow",
        },
        {
          selector: "typeLike",
          format: ["PascalCase"],
          leadingUnderscore: "allow",
        },
      ],
      "@typescript-eslint/no-empty-object-type": [
        "error",
        { allowInterfaces: "with-single-extends" },
      ],
      complexity: ["error", 30],
      "max-statements": ["error", 50],
      "max-depth": ["error", 4],
      "max-nested-callbacks": ["error", 4],
      "no-console": "error",
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: { "no-console": ["error", { allow: ["warn"] }] },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/lib/haptics.ts", "src/lib/haptics.test.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: [HAPTICS_IMPORT],
        },
      ],
    },
  },
  {
    files: ["src/**/*.test.ts"],
    ignores: ["src/lib/haptics.test.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        { paths: [HAPTICS_IMPORT, CONVEX_TEST_IMPORT] },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "CallExpression[callee.property.name='finishAllScheduledFunctions'] MemberExpression[property.name='runAllTimers']",
          message:
            "Pass vi.runOnlyPendingTimers. runAllTimers never lets promises settle inside one call, so a timer that waits on async work aborts the test after 10000 timers when the machine is busy.",
        },
      ],
    },
  },
  {
    files: ["src/app/**/*.{test,spec}.{js,jsx,ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "Program",
          message:
            "Expo Router bundles every file under src/app into the app. Move this test next to the code it tests under src/lib or src/components.",
        },
      ],
    },
  },
  {
    files: ["src/lib/analytics.ts", "**/*.test.{ts,tsx}"],
    rules: { "no-console": "off" },
  },
]);
