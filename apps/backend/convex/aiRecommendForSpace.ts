import { v } from "convex/values";
import { internalAction } from "./_generated/server";

export const recommendForSpace = internalAction({
  args: { spaceId: v.id("spaces") },
  returns: v.null(),
  handler: async () => null,
});
