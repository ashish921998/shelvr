const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");
const checkFile = require("eslint-plugin-check-file");

const CONVEX_TEST_IMPORT = {
  name: "convex-test",
  importNames: ["convexTest"],
  allowTypeImports: true,
  message:
    "Build the harness with newConvexTest() from convex/test.setup.ts. It registers the rate-limiter component, without which any mutation that calls rateLimiter.limit fails.",
};

const RAW_PUBLIC_BUILDER_MESSAGE =
  "Build a public query or mutation with authedQuery or authedMutation from model/auth.ts; they refuse a signed-out or deleting caller before the handler. Server-only functions use internalQuery or internalMutation. A function that must answer a signed-out or deleting caller goes in PUBLIC_ON_PURPOSE (model/publicFunctions.ts) with a reason, and its module joins this rule's ignores in eslint.config.js.";

const PUBLIC_ON_PURPOSE_MODULES = [
  "convex/model/auth.ts",
  "convex/devFixtures.ts",
  "convex/freeSaves.ts",
  "convex/notifications.ts",
  "convex/passportShares.ts",
  "convex/sharedLists.ts",
  "convex/users.ts",
];

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ["dist/*", "convex/_generated/**"],
  },
  {
    files: ["**/*.{ts,tsx}"],
    ignores: ["convex/_generated/**", "modules/**"],
    plugins: { "check-file": checkFile },
    rules: {
      "check-file/filename-naming-convention": [
        "error",
        {
          "convex/**/*.{ts,tsx}": "CAMEL_CASE",
          "src/!(app)/**/*.{ts,tsx}": "KEBAB_CASE",
        },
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
          paths: [
            {
              name: "expo-haptics",
              message:
                "Use haptics from @/lib/haptics: selection, impact or success. It keeps one feel across the app and a failed haptic can never fail an action. See Haptics in docs/architecture/design-system.md.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["convex/**/*.ts"],
    ignores: ["convex/**/*.test.ts", "convex/test.setup.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "CallExpression[callee.property.name='filter'][arguments.0.type='ArrowFunctionExpression'][arguments.0.params.0.name='q']",
          message:
            "A database .filter((q) => ...) scans the whole table. Add or use an index and read it with .withIndex(name, (q) => ...), or a search index. A filter on an array is fine: name its parameter for the row, not q.",
        },
      ],
    },
  },
  {
    files: ["convex/**/*.test.ts"],
    rules: {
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
    files: ["convex/**/*.ts"],
    ignores: ["convex/test.setup.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        { paths: [CONVEX_TEST_IMPORT] },
      ],
    },
  },
  {
    files: ["convex/**/*.{ts,tsx}"],
    ignores: [
      "convex/**/*.test.{ts,tsx}",
      "convex/test.setup.ts",
      ...PUBLIC_ON_PURPOSE_MODULES,
    ],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: [CONVEX_TEST_IMPORT],
          patterns: [
            {
              regex: "(^|/)_generated/server(\\.js)?$",
              importNames: ["query", "mutation"],
              message: RAW_PUBLIC_BUILDER_MESSAGE,
            },
          ],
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
    files: [
      "convex/model/log.ts",
      "src/lib/analytics.ts",
      "**/*.test.{ts,tsx}",
    ],
    rules: { "no-console": "off" },
  },
]);
