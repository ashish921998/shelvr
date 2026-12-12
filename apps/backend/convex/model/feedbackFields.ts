import { v } from "convex/values";

export const feedbackSurfaceValidator = v.union(
  v.literal("home"),
  v.literal("profile"),
);

export const feedbackStoredSurfaceValidator = v.union(
  v.literal("home"),
  v.literal("profile"),
  v.literal("chat"),
);

export const feedbackPlatformValidator = v.union(
  v.literal("ios"),
  v.literal("android"),
);

export const feedbackDeliveryStatusValidator = v.union(
  v.literal("pending"),
  v.literal("unconfigured"),
  v.literal("delivered"),
  v.literal("failed"),
  v.literal("expired"),
  v.literal("exhausted"),
);
