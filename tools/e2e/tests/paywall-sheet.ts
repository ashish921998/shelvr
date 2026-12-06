import { existsSync, readFileSync, statSync } from "node:fs";

import { expect, type Locator, type Screen } from "e2e";

import { pollUntil, ToolStoppedError } from "./poll.ts";

export async function closePaywallTo(
  screen: Screen,
  destination: Locator,
): Promise<void> {
  // The underlying screen can remain visible in AX during native presentation.
  // Send Close, then require the paywall itself to disappear before returning.
  await pollUntil(
    async () => {
      await screen.getByRole("button", "Close").first().tap();
      return expect(paywallTitle(screen))
        .toBeHidden({ timeout: 2000 })
        .then(() => true)
        .catch(() => false);
    },
    { timeout: 30_000 },
  );
  await expect(destination).toBeVisible({ timeout: 30_000 });
}

export function paywallTitle(screen: Screen) {
  return screen
    .getByText(
      /^(Make plans from your saves\.|Make date night easy\.|Plan .+ from your saves\.|Know where to eat next\.|Your passport has \d+ cit(y|ies))$/,
    )
    .first();
}

const STORE_DOWN = "RevenueCat did not answer";

const PAYWALL_LOAD_MS = 180_000;

const METRO_LOG = new URL("../.e2e/metro.log", import.meta.url);

const REVENUECAT_FAILED = /\[RevenueCat\].*API request failed/;

const REVENUECAT_REQUEST_MS = 60_000;

function metroLogSize(): number {
  return existsSync(METRO_LOG) ? statSync(METRO_LOG).size : 0;
}

async function revenueCatFailsWithin(offset: number): Promise<boolean> {
  const deadline = Date.now() + REVENUECAT_REQUEST_MS;
  while (!revenueCatFailedSince(offset) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return revenueCatFailedSince(offset);
}

function revenueCatFailedSince(offset: number): boolean {
  if (!existsSync(METRO_LOG)) return false;
  const log = readFileSync(METRO_LOG);
  return REVENUECAT_FAILED.test(log.subarray(offset).toString("utf8"));
}

async function waitForPaywall(
  screen: Screen,
  logStart: number,
  prompt?: Locator,
): Promise<boolean> {
  const title = paywallTitle(screen);
  const loadFailed = screen.getByText(/^We couldn’t load subscription options/);
  const signIn = screen.getByTestId("dev-login-button");
  let prompted = false;
  const outage = (what: string, cause?: unknown) =>
    revenueCatFailedSince(logStart)
      ? new Error(`${STORE_DOWN}: ${what}`, { cause })
      : undefined;
  await pollUntil(
    async () => {
      if ((await title.isVisible()) || (await signIn.isVisible())) return true;
      if (prompt && (await prompt.isVisible())) {
        await prompt.tap();
        prompted = true;
      } else if (await loadFailed.isVisible()) {
        await screen.getByLabel("Try again").tap({ timeout: 5000 });
      }
      return false;
    },
    { timeout: PAYWALL_LOAD_MS },
  ).catch((error: unknown) => {
    if (error instanceof ToolStoppedError) throw error;
    throw outage("the paywall never loaded", error) ?? error;
  });
  if (!(await title.isVisible())) {
    throw (await revenueCatFailsWithin(logStart))
      ? new Error(
          `${STORE_DOWN}: onboarding went on to sign-in without the paywall`,
        )
      : new Error("Sign-in showed where the paywall was expected");
  }
  await expect(screen.getByRole("button", "Continue").last()).toBeVisible();
  return prompted;
}

export async function expectPaywall(screen: Screen): Promise<void> {
  await waitForPaywall(screen, metroLogSize());
}

export async function continueToPaywall(
  screen: Screen,
  from: Locator,
): Promise<Locator> {
  const logStart = metroLogSize();
  await from.tap({ timeout: 30_000 });
  const notNow = screen.getByRole("button", "Not now");
  return (await waitForPaywall(screen, logStart, notNow)) ? notNow : from;
}

export async function openPaywallPlans(screen: Screen): Promise<void> {
  await screen.getByRole("button", "Continue").last().tap();
  await expect(screen.getByText("How your trial works")).toBeVisible();
  await screen.getByRole("button", "See plans").last().tap();
  await expect(screen.getByRole("button", /^Yearly, /)).toBeVisible();
  await expect(screen.getByRole("button", /^Weekly, /)).toBeVisible();
  await expect(screen.getByRole("button", "Restore")).toBeVisible();
}
