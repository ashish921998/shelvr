import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { beforeEach } from "@e2e-dev/mobile";
import { expect, type Locator, type Screen } from "e2e";

import { openUntilReady } from "./launch.ts";
import { pollUntil } from "./poll.ts";

const BUNDLE_TIMEOUT = 180_000;

/** The engine delays a tap only on a control that appeared or moved with the last action. */
export const SHEET_TRANSITION_MS = 1000;

const ADD_SHEET_WAIT_MS = 3000;

const PROFILE_WAIT_MS = 15_000;

export function startOnSeededHome(options: { reset?: "settings" } = {}): void {
  const fromBackend =
    options.reset !== "settings" && process.env.E2E_FIXTURE_RESET === "backend";
  beforeEach(async ({ app, screen }) => {
    if (fromBackend) await resetFixturesFromBackend();
    const profile = screen.getByRole("button", "Profile");
    const devLogin = screen.getByTestId("dev-login-button");
    const openerSignIn = screen.getByRole(
      "button",
      /^Already have an account\?/,
    );
    await openUntilReady(
      screen,
      () => app.open(),
      async () =>
        (await profile.isVisible()) ||
        (await devLogin.isVisible()) ||
        (await openerSignIn.isVisible()),
    );
    if (await openerSignIn.isVisible())
      await tapUntilVisible(openerSignIn, devLogin, {
        waitMs: 10_000,
        timeout: 60_000,
      });
    const wasSignedIn = await profile.isVisible();
    if (!wasSignedIn) await devLogin.tap({ timeout: 30_000 });
    await expect(profile).toBeVisible({ timeout: 60_000 });
    if (fromBackend && wasSignedIn) return openHome(screen);

    if (fromBackend) await resetFixturesFromBackend();
    else await resetThroughSettings(screen, profile);

    await openUntilReady(
      screen,
      () => app.open(),
      () => profile.isVisible(),
    );
    await openHome(screen);
  });
}

export async function openHome(screen: Screen): Promise<void> {
  await tapUntilVisible(
    screen.getByRole("button", "Library"),
    screen.getByTestId("home-search-input"),
    { waitMs: 10_000, timeout: 60_000 },
  );
}

export async function openCities(screen: Screen): Promise<void> {
  await screen.getByRole("button", /^Cities(?:,|$)/).tap({ timeout: 30_000 });
}

// The Convex CLI reads its deployment from .env.local in this directory.
const BACKEND_DIR = fileURLToPath(
  new URL("../../../apps/backend/", import.meta.url),
);

async function resetFixturesFromBackend(): Promise<void> {
  await promisify(execFile)(
    "npx",
    ["convex", "run", "devFixtures:resetAnonymousUsersForE2e"],
    { cwd: BACKEND_DIR, timeout: 60_000 },
  );
}

async function resetThroughSettings(
  screen: Screen,
  profile: Locator,
): Promise<void> {
  const settings = screen.getByRole("button", "Settings");
  await tapUntilVisible(profile, settings, {
    waitMs: PROFILE_WAIT_MS,
    timeout: BUNDLE_TIMEOUT,
  });
  await settings.tap();
  const reset = screen.getByTestId("reset-flow-fixtures");
  await scrollSettingsTo(screen, reset);
  await reset.tap();
  await screen.getByRole("button", "Reset").tap();
  await expect(screen.getByText("Flow fixtures ready")).toBeVisible({
    timeout: 30_000,
  });
  await screen.getByRole("button", "OK").tap();
}

export async function scrollSettingsTo(
  screen: Screen,
  target: Locator,
): Promise<void> {
  await expect(screen.getByRole("button", "Sheet Grabber")).toHaveValue(
    "Expanded",
    { timeout: 30_000 },
  );
  await new Promise((resolve) => setTimeout(resolve, SHEET_TRANSITION_MS));
  // scrollUntilVisible throws on the first swipe that moves nothing.
  await screen.scrollUntilVisible(target).catch(async (error: unknown) => {
    if (!String(error).includes("moved nothing")) throw error;
    await new Promise((resolve) => setTimeout(resolve, SHEET_TRANSITION_MS));
    await screen.scrollUntilVisible(target);
  });
}

export async function fillField(field: Locator, value: string): Promise<void> {
  try {
    await field.fill(value);
  } catch (error) {
    // The field may hold none, part or all of the text when the runner cannot confirm it.
    if (!String(error).includes("could not confirm the typed text")) {
      throw error;
    }
    const landed = await expect(field)
      .toHaveValue(value, { timeout: 2000 })
      .then(() => true)
      .catch(() => false);
    if (!landed) await field.fill(value);
  }
}

export async function tapUntilVisible(
  control: Locator,
  result: Locator,
  { waitMs, timeout }: { waitMs: number; timeout: number },
): Promise<void> {
  await pollUntil(
    async () => {
      if (await result.isVisible()) return true;
      await control.tap({ timeout: Math.min(waitMs, timeout) });
      await expect(result)
        .toBeVisible({ timeout: waitMs })
        .catch(() => undefined);
      return result.isVisible();
    },
    { timeout },
  );
}

export async function openAddSheet(screen: Screen): Promise<Locator> {
  const input = screen.getByTestId("add-article-input");
  const pasteLink = screen.getByRole("button", /^Paste a link,/);
  await tapUntilVisible(screen.getByRole("button", "Add"), pasteLink, {
    waitMs: ADD_SHEET_WAIT_MS,
    timeout: 60_000,
  });
  await pasteLink.tap();
  await expect(input).toBeVisible({ timeout: 30_000 });
  return input;
}
