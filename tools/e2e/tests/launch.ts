import { existsSync } from "node:fs";

import type { Device } from "@e2e-dev/mobile";
import { expect, type Screen } from "e2e";

import { pollUntil } from "./poll.ts";

const localEnvironment = new URL("../.env.local", import.meta.url);
const ci = process.env.CI?.trim().toLowerCase() ?? "";
if (["", "0", "false"].includes(ci) && existsSync(localEnvironment)) {
  process.loadEnvFile(localEnvironment);
}

export const METRO_PORT = process.env.E2E_METRO_PORT ?? "8091";
export const METRO_URL = `http://localhost:${METRO_PORT}`;

export const BUNDLE_ID = "app.shelvr.save.dev";

const BUNDLE_URL = `${METRO_URL}/apps/native/index.ts.bundle?${new URLSearchParams(
  {
    platform: "ios",
    dev: "true",
    hot: "false",
    lazy: "true",
    "transform.engine": "hermes",
    "transform.bytecode": "1",
    "transform.routerRoot": "src/app",
    unstable_transformProfile: "hermes-stable",
  },
)}`;

export const LAUNCH_ARGUMENTS = [
  "--initialUrl",
  BUNDLE_URL,
  "-AppleLanguages",
  "(en)",
  "-AppleLocale",
  "en_US",
  "-EXDevMenuShowsAtLaunch",
  "NO",
  "-EXDevMenuIsOnboardingFinished",
  "YES",
  "-EXDevMenuShowFloatingActionButton",
  "NO",
  "-E2EHideLogBox",
  "YES",
  "-E2EStillMotion",
  "YES",
];

const LAUNCHER_GRACE_MS = 15_000;

const STALLED_LAUNCH_MS = 75_000;

export async function openUntilReady(
  screen: Screen,
  open: () => Promise<void>,
  ready: () => Promise<boolean>,
): Promise<void> {
  const launcher = screen.getByText("Searching for development servers...");
  let openedAt = 0;
  const reopen = async () => {
    await open();
    openedAt = Date.now();
  };
  await reopen();
  await pollUntil(
    async () => {
      if (await ready()) return true;
      const sinceOpen = Date.now() - openedAt;
      const stuckOnLauncher =
        sinceOpen > LAUNCHER_GRACE_MS && (await launcher.isVisible());
      if (sinceOpen > STALLED_LAUNCH_MS || stuckOnLauncher) await reopen();
      return false;
    },
    { timeout: 180_000 },
  );
  await expect(screen.getByRole("image", "Shelvr")).toBeHidden({
    timeout: 30_000,
  });
}

export async function relaunchWith(
  device: Device,
  screen: Screen,
  launchArguments: readonly string[],
  ready: () => Promise<boolean>,
): Promise<void> {
  await openUntilReady(
    screen,
    () => device.openApp(BUNDLE_ID, { relaunch: true, launchArguments }),
    ready,
  );
}
