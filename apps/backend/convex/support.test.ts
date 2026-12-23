// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import { newConvexTest, signedInUser, setTestConsent } from "./test.setup";
import { SUPPORT_GUIDE } from "./model/supportGuide";
import en from "../../../locales/en.json";

const generateObject = vi.hoisted(() => vi.fn());
vi.mock("ai", async (original) => ({
  ...(await original<typeof import("ai")>()),
  generateObject,
}));

beforeEach(() => {
  generateObject.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const question = { message: "Where do I search?", history: [] };

describe("Shelvr help", () => {
  it("keeps navigation guidance aligned with the app", () => {
    for (const label of [
      en["navigation.map"],
      en["navigation.library"],
      en["common.add"],
      en["addSheet.title"],
      en["plan.goOut"],
      en["calendar.planDateOrTrip"],
      en["search.placeholder"],
      en["navigation.profile"],
      en["homePlaces.cities"],
      en["common.seeAll"],
      en["homePlaces.allSaves"],
      en["homePlaces.recents"],
      en["addSheet.pasteLink"],
      en["pro.restore"],
      en["support.contact"],
      en["tripPlanner.tripActions"],
      en["tripPlanner.changeStartDate"],
      en["tripSetup.startDate"],
      en["tripPlanner.addDay"],
      en["tripPlanner.removeLastDay"],
    ]) {
      expect(SUPPORT_GUIDE).toContain(label);
    }
    expect(SUPPORT_GUIDE).not.toContain("Explore and Search");
    expect(SUPPORT_GUIDE).toContain("On Map, tap the bookmark");
    expect(SUPPORT_GUIDE).toContain("In Library, tap the folded map");
    expect(SUPPORT_GUIDE).toContain('signpost on the right opens "Go out"');
    expect(SUPPORT_GUIDE).toContain("Go out below the walking figure");
    expect(SUPPORT_GUIDE).toContain(
      `"${en["datePlan.inviteDate"]}" opens "${en["datePlan.inviteTitle"]}" with the message. Tap "${en["datePlan.send"]}" there to share it.`,
    );
  });

  it("answers using only the guide, recent chat and current question", async () => {
    const t = newConvexTest();
    const { t: user } = await signedInUser(t, { email: "unused@example.com" });
    generateObject.mockResolvedValue({
      object: { reply: "  Tap Explore.  ", needsSupport: false },
    });
    const result = await user.action(api.support.ask, {
      message: "  Where? ",
      history: ["Search?", "Open Explore."],
    });
    expect(result).toBe("Tap Explore.");
    expect(generateObject).toHaveBeenCalledOnce();
    expect(generateObject.mock.calls[0][0]).toMatchObject({
      system: expect.stringContaining(SUPPORT_GUIDE),
      messages: [
        { role: "user", content: "Search?" },
        { role: "assistant", content: "Open Explore." },
        { role: "user", content: "Where?" },
      ],
    });
  });

  it("never sends signed-out or opted-out messages to the model", async () => {
    const t = newConvexTest();
    await expect(t.action(api.support.ask, question)).rejects.toThrow(
      /Not authenticated/,
    );
    const { t: user, userId } = await signedInUser(t);
    await t.run((ctx) => setTestConsent(ctx, userId, "declined"));
    expect(await user.action(api.support.ask, question)).toBeNull();
    expect(generateObject).not.toHaveBeenCalled();
  });

  it("drops the response when consent changes in flight", async () => {
    const t = newConvexTest();
    const { t: user, userId } = await signedInUser(t);
    generateObject.mockImplementation(async () => {
      await t.run((ctx) => setTestConsent(ctx, userId, "declined"));
      return { object: { reply: "Old response", needsSupport: false } };
    });
    expect(await user.action(api.support.ask, question)).toBeNull();
    expect(generateObject).toHaveBeenCalledOnce();
  });

  it.each(["contact", "empty", "timeout"])(
    "offers manual contact for %s without creating or sending feedback",
    async (kind) => {
      const t = newConvexTest();
      const { t: user } = await signedInUser(t);
      const fetch = vi.fn();
      vi.stubGlobal("fetch", fetch);
      if (kind === "timeout")
        generateObject.mockRejectedValue(new Error("timeout"));
      else
        generateObject.mockResolvedValue({
          object: {
            reply: kind === "empty" ? " " : "Forwarded",
            needsSupport: kind === "contact",
          },
        });
      expect(await user.action(api.support.ask, question)).toBeNull();
      expect(
        await t.run((ctx) => ctx.db.query("feedbackSubmissions").first()),
      ).toBeNull();
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it("rejects invalid or excessive context before calling Gemini", async () => {
    const t = newConvexTest();
    const { t: user } = await signedInUser(t);
    for (const args of [
      { ...question, message: " " },
      { ...question, message: "🌊".repeat(1001) },
      { ...question, history: ["orphan"] },
      { ...question, history: Array(8).fill("text") },
      { ...question, history: ["q", "a".repeat(4001)] },
    ])
      await expect(user.action(api.support.ask, args)).rejects.toThrow(
        /Invalid support/,
      );
    expect(generateObject).not.toHaveBeenCalled();
  });
});
