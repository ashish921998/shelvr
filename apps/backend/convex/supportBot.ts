import { v } from "convex/values";
import { generateObject, type ModelMessage } from "ai";
import { z } from "zod";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { MODEL, isModelTimeout, modelCallOptions } from "./model/aiProvider";
import { logEvent } from "./model/log";
import { SUPPORT_BOT_INSTRUCTIONS } from "./model/supportGuide";
import type { SupportAuthor } from "./model/supportChat";

const BOT_TIMEOUT_MS = 20_000;

const botAnswerSchema = z.object({
  reply: z.string(),
  handoff: z.boolean(),
});

function modelMessages(
  history: { author: SupportAuthor; body: string }[],
): ModelMessage[] {
  return history.map(({ author, body }) =>
    author === "user"
      ? { role: "user", content: body }
      : {
          role: "assistant",
          content: author === "team" ? `[Shelvr team] ${body}` : body,
        },
  );
}

export const reply = internalAction({
  args: { userId: v.string(), messageId: v.id("supportMessages") },
  returns: v.null(),
  handler: async (ctx, { userId, messageId }) => {
    const context = await ctx.runQuery(internal.support.botContext, {
      userId,
      messageId,
      now: Date.now(),
    });
    if (context === null) return null;
    if (!context.allowed) {
      await ctx.runMutation(internal.support.recordBotReply, {
        userId,
        messageId,
        handoff: "ai_off",
      });
      return null;
    }
    try {
      const { object } = await generateObject({
        model: MODEL,
        ...modelCallOptions(BOT_TIMEOUT_MS),
        system: SUPPORT_BOT_INSTRUCTIONS,
        schema: botAnswerSchema,
        messages: modelMessages(context.history),
      });
      logEvent("info", "support_bot_replied", { handoff: object.handoff });
      await ctx.runMutation(internal.support.recordBotReply, {
        userId,
        messageId,
        reply: object.reply,
        ...(object.handoff ? { handoff: "bot" as const } : {}),
      });
    } catch (error) {
      logEvent("error", "support_bot_failed", {
        reason: isModelTimeout(error) ? "model_timeout" : "failed",
      });
      await ctx.runMutation(internal.support.recordBotReply, {
        userId,
        messageId,
        handoff: "bot_error",
      });
    }
    return null;
  },
});
