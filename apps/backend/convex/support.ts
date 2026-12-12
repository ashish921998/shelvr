import { generateObject, type ModelMessage } from "ai";
import { v } from "convex/values";
import { z } from "zod";
import { internal } from "./_generated/api";
import { action, internalMutation, internalQuery } from "./_generated/server";
import { aiAllowed } from "./aiConsent";
import { MODEL, isModelTimeout, modelCallOptions } from "./model/aiProvider";
import { requireUserId } from "./model/auth";
import { logEvent } from "./model/log";
import { rateLimiter } from "./model/rateLimiter";
import { SUPPORT_BOT_INSTRUCTIONS } from "./model/supportGuide";

const MAX_QUESTION = 2000;
const MAX_ANSWER = 4000;
const MAX_HISTORY = 6;
const answerSchema = z.object({ reply: z.string(), needsSupport: z.boolean() });

export const beginQuestion = internalMutation({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    if (!(await aiAllowed(ctx, userId))) return false;
    await rateLimiter.limit(ctx, "supportMessage", {
      key: userId,
      throws: true,
    });
    return true;
  },
});

export const stillAllowed = internalQuery({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => aiAllowed(ctx, await requireUserId(ctx)),
});

function modelMessages(message: string, history: string[]): ModelMessage[] {
  if (
    !message ||
    message.length > MAX_QUESTION ||
    history.length > MAX_HISTORY ||
    history.length % 2 !== 0
  )
    throw new Error("Invalid support question");
  const messages = history.map((content, index): ModelMessage => {
    const question = index % 2 === 0;
    if (
      !content.trim() ||
      content.length > (question ? MAX_QUESTION : MAX_ANSWER)
    )
      throw new Error("Invalid support context");
    return { role: question ? "user" : "assistant", content };
  });
  return [...messages, { role: "user", content: message }];
}

export const ask = action({
  args: { message: v.string(), history: v.array(v.string()) },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { message, history }): Promise<string | null> => {
    const messages = modelMessages(message.trim(), history);
    if (!(await ctx.runMutation(internal.support.beginQuestion, {})))
      return null;
    let answer: z.infer<typeof answerSchema>;
    try {
      const { object } = await generateObject({
        model: MODEL,
        ...modelCallOptions(20_000),
        system: SUPPORT_BOT_INSTRUCTIONS,
        schema: answerSchema,
        messages,
      });
      answer = object;
    } catch (error) {
      logEvent("error", "support_bot_failed", {
        reason: isModelTimeout(error) ? "model_timeout" : "failed",
      });
      return null;
    }
    const reply = answer.reply.trim();
    if (answer.needsSupport || !reply || reply.length > MAX_ANSWER) return null;
    return (await ctx.runQuery(internal.support.stillAllowed, {}))
      ? reply
      : null;
  },
});
