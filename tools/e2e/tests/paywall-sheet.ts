import { expect, type Locator, type Screen } from "e2e";
import { pollUntil } from "./poll.ts";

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

function paywallLoadFailed(screen: Screen) {
  return screen.getByText(/^We couldn’t load subscription options/);
}

export async function expectPaywall(screen: Screen): Promise<void> {
  const title = paywallTitle(screen);
  const loadFailed = paywallLoadFailed(screen);
  const signIn = screen.getByTestId("dev-login-button");
  let sawLoadFailed = false;
  await pollUntil(
    async () => {
      if ((await title.isVisible()) || (await signIn.isVisible())) return true;
      if (await loadFailed.isVisible()) {
        sawLoadFailed = true;
        await screen.getByLabel("Try again").tap({ timeout: 5000 });
      }
      return false;
    },
    { timeout: PAYWALL_LOAD_MS },
  ).catch((error: unknown) => {
    if (!sawLoadFailed) throw error;
    throw new Error(
      `${STORE_DOWN}: the paywall still could not load subscription options`,
      { cause: error },
    );
  });
  if (!(await title.isVisible()) && (await signIn.isVisible()))
    throw new Error(
      `${STORE_DOWN}: onboarding went on to sign-in without the paywall`,
    );
  await expect(screen.getByRole("button", "Continue").last()).toBeVisible();
}

export async function continueToPaywall(
  screen: Screen,
  from: Locator,
): Promise<Locator> {
  await from.tap({ timeout: 30_000 });
  const notNow = screen.getByRole("button", "Not now");
  await pollUntil(
    async () =>
      (await notNow.isVisible()) ||
      (await paywallTitle(screen).isVisible()) ||
      (await paywallLoadFailed(screen).isVisible()) ||
      (await screen.getByTestId("dev-login-button").isVisible()),
    { timeout: 60_000 },
  );
  const asked = await notNow.isVisible();
  if (asked) await notNow.tap();
  await expectPaywall(screen);
  return asked ? notNow : from;
}

export async function openPaywallPlans(screen: Screen): Promise<void> {
  await screen.getByRole("button", "Continue").last().tap();
  await expect(screen.getByText("How your trial works")).toBeVisible();
  await screen.getByRole("button", "See plans").last().tap();
  await expect(screen.getByRole("button", /^Yearly, /)).toBeVisible();
  await expect(screen.getByRole("button", /^Weekly, /)).toBeVisible();
  await expect(screen.getByRole("button", "Restore")).toBeVisible();
}
