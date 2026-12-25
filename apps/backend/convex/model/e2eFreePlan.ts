import { env } from "../_generated/server";
import { fakeAiLocks } from "./fakeAi";

export const E2E_FREE_PRODUCT = "e2e.free";

export function onLocalE2eBackend(): boolean {
  return fakeAiLocks({
    E2E_FAKE_AI: env.E2E_FAKE_AI,
    AUTH_ENABLE_ANONYMOUS: env.AUTH_ENABLE_ANONYMOUS,
    GOOGLE_GENERATIVE_AI_API_KEY: env.GOOGLE_GENERATIVE_AI_API_KEY,
    CONVEX_CLOUD_URL: process.env.CONVEX_CLOUD_URL,
  }).enabled;
}
