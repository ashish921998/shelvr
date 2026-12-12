import type { ConvexAuthConfig } from "@convex-dev/auth/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

type AfterUserSaved = NonNullable<
  NonNullable<ConvexAuthConfig["callbacks"]>["afterUserCreatedOrUpdated"]
>;

export function emailKey(email: string): string {
  return email.trim().toLowerCase();
}

export async function syncEmailKeyOf(
  ctx: MutationCtx,
  user: Doc<"users">,
): Promise<void> {
  const key = user.email ? emailKey(user.email) : undefined;
  if (user.emailKey !== key) await ctx.db.patch(user._id, { emailKey: key });
}

export const keepEmailKey = async (
  authCtx: Parameters<AfterUserSaved>[0],
  { userId }: Pick<Parameters<AfterUserSaved>[1], "userId">,
) => {
  const ctx = authCtx as unknown as MutationCtx;
  const user = await ctx.db.get(userId as Id<"users">);
  if (user) await syncEmailKeyOf(ctx, user);
};
