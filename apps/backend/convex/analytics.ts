"use node";

import { v } from "convex/values";
import { env, internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { logEvent } from "./model/log";
import { paymentTelemetryValidator } from "./model/paymentTelemetry";
import { saveSourceValidator } from "./model/saveSource";
import {
  enrichmentValidator,
  failureReasonValidator,
} from "./model/itemFields";
import {
  deliverAccountEvent,
  newDeliveryId,
  scheduleCaptureRetry,
} from "./model/posthogCapture";

const MAX_PAYMENT_ATTEMPTS = 5;
const MAX_SAVE_ATTEMPTS = 3;
const MAX_NOTIFICATION_ATTEMPTS = 3;
const MAX_ITEM_PROCESSED_ATTEMPTS = 3;

const CLIENT_ID =
  /^(?:[a-z]{1,16}:){0,2}(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{64})(?::\d{1,4})?$/i;

function clientId(value: string | undefined): string | undefined {
  return value !== undefined && CLIENT_ID.test(value) ? value : undefined;
}

export const capturePayment = internalAction({
  args: {
    payment: paymentTelemetryValidator,
    attempt: v.optional(v.number()),
    deliveryId: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const deliveryId = args.deliveryId ?? newDeliveryId();
    const { payment } = args;
    const delivery = await deliverAccountEvent(ctx, {
      event: payment.event,
      distinctId: payment.userId,
      deliveryId,
      timestamp: payment.timestamp,
      properties: {
        $process_person_profile: false,
        environment:
          env.OBSERVABILITY_ENV === "production"
            ? payment.environment
            : "development",
        store_environment: payment.environment,
        analytics_version: 1,
        revenuecat_event_id: payment.eventId,
        product_id: payment.product_id,
        payment_kind: payment.payment_kind,
        country_code: payment.country_code,
        revenue_usd: payment.revenue_usd,
        cancel_reason: payment.cancel_reason,
        cancel_category: payment.cancel_category,
      },
    });
    if (delivery.status === "owner_unavailable") return null;
    if (delivery.status === "delivered") return null;
    if (delivery.status === "rejected") {
      throw new Error(`Payment analytics HTTP ${delivery.httpStatus}`);
    }
    const attempt = args.attempt ?? 0;
    const retried = await scheduleCaptureRetry(
      attempt,
      MAX_PAYMENT_ATTEMPTS,
      (delayMs, nextAttempt) =>
        ctx.scheduler.runAfter(delayMs, internal.analytics.capturePayment, {
          ...args,
          deliveryId,
          attempt: nextAttempt,
        }),
    );
    if (!retried) {
      throw delivery.status === "unconfigured"
        ? new Error("Payment analytics is not configured")
        : (delivery.error ??
            new Error(`Payment analytics HTTP ${delivery.httpStatus}`));
    }
    return null;
  },
});

export const captureSave = internalAction({
  args: {
    itemId: v.id("items"),
    userId: v.string(),
    itemType: v.union(v.literal("image"), v.literal("link"), v.literal("note")),
    savedAt: v.number(),
    sessionId: v.optional(v.string()),
    saveSource: v.optional(saveSourceValidator),
    operationId: v.optional(v.string()),
    photoCount: v.optional(v.number()),
    storedBytes: v.optional(v.number()),
    attempt: v.optional(v.number()),
    eventId: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!env.POSTHOG_PROJECT_TOKEN) return null;
    const eventId = args.eventId ?? newDeliveryId();
    const delivery = await deliverAccountEvent(ctx, {
      event: "item_saved",
      distinctId: args.userId,
      deliveryId: eventId,
      timestamp: args.savedAt,
      properties: {
        $process_person_profile: false,
        item_id: args.itemId,
        item_type: args.itemType,
        saved_at: args.savedAt,
        save_session_id: clientId(args.sessionId),
        save_source: args.saveSource,
        operation_id: clientId(args.operationId),
        photo_count: args.photoCount,
        stored_bytes: args.storedBytes,
        analytics_version: 1,
      },
    });
    if (delivery.status === "owner_unavailable") return null;
    if (delivery.status === "delivered") return null;
    if (delivery.status === "rejected") {
      logEvent("warn", "save_telemetry_rejected", {
        status: delivery.httpStatus,
      });
      return null;
    }
    const attempt = args.attempt ?? 0;
    const retried = await scheduleCaptureRetry(
      attempt,
      MAX_SAVE_ATTEMPTS,
      (delayMs, nextAttempt) =>
        ctx.scheduler.runAfter(delayMs, internal.analytics.captureSave, {
          ...args,
          attempt: nextAttempt,
          eventId,
        }),
    );
    if (!retried) {
      logEvent("warn", "save_telemetry_delivery_failed", {
        attempts: attempt + 1,
      });
    }
    return null;
  },
});

export const capturePassportLinkOpen = internalAction({
  args: {
    ownerId: v.id("users"),
    openedAt: v.number(),
    attempt: v.optional(v.number()),
    eventId: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const eventId = args.eventId ?? newDeliveryId();
    const delivery = await deliverAccountEvent(ctx, {
      event: "passport_link_opened",
      distinctId: args.ownerId,
      deliveryId: eventId,
      timestamp: args.openedAt,
      properties: { $process_person_profile: false, analytics_version: 1 },
    });
    if (delivery.status !== "retryable") {
      if (delivery.status === "rejected") {
        logEvent("warn", "passport_link_open_capture_failed", {
          status: delivery.status,
        });
      }
      return null;
    }
    const attempt = args.attempt ?? 0;
    const retried = await scheduleCaptureRetry(
      attempt,
      MAX_SAVE_ATTEMPTS,
      (delayMs, nextAttempt) =>
        ctx.scheduler.runAfter(
          delayMs,
          internal.analytics.capturePassportLinkOpen,
          { ...args, attempt: nextAttempt, eventId },
        ),
    );
    if (!retried) {
      logEvent("warn", "passport_link_open_capture_failed", {
        status: delivery.status,
        attempts: attempt + 1,
      });
    }
    return null;
  },
});

export const captureItemProcessed = internalAction({
  args: {
    itemId: v.id("items"),
    userId: v.string(),
    itemType: v.union(v.literal("image"), v.literal("link"), v.literal("note")),
    outcome: v.union(v.literal("ready"), v.literal("failed")),
    failureReason: v.optional(failureReasonValidator),
    enrichment: v.optional(enrichmentValidator),
    processingMs: v.number(),
    finishedAt: v.number(),
    attempt: v.optional(v.number()),
    eventId: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!env.POSTHOG_PROJECT_TOKEN) return null;
    const eventId = args.eventId ?? newDeliveryId();
    const delivery = await deliverAccountEvent(ctx, {
      event: "item_processed",
      distinctId: args.userId,
      deliveryId: eventId,
      timestamp: args.finishedAt,
      properties: {
        $process_person_profile: false,
        item_id: args.itemId,
        item_type: args.itemType,
        outcome: args.outcome,
        failure_reason: args.failureReason,
        enrichment: args.enrichment,
        processing_ms: args.processingMs,
        analytics_version: 1,
      },
    });
    if (delivery.status === "owner_unavailable") return null;
    if (delivery.status === "delivered") return null;
    if (delivery.status === "rejected") {
      logEvent("warn", "item_processed_telemetry_rejected", {
        status: delivery.httpStatus,
      });
      return null;
    }
    const attempt = args.attempt ?? 0;
    const retried = await scheduleCaptureRetry(
      attempt,
      MAX_ITEM_PROCESSED_ATTEMPTS,
      (delayMs, nextAttempt) =>
        ctx.scheduler.runAfter(
          delayMs,
          internal.analytics.captureItemProcessed,
          {
            ...args,
            attempt: nextAttempt,
            eventId,
          },
        ),
    );
    if (!retried) {
      logEvent("warn", "item_processed_telemetry_delivery_failed", {
        attempts: attempt + 1,
      });
    }
    return null;
  },
});

export const captureNotification = internalAction({
  args: {
    userId: v.string(),
    notificationId: v.string(),
    kind: v.string(),
    itemCount: v.number(),
    delivered: v.boolean(),
    sentAt: v.number(),
    attempt: v.optional(v.number()),
    eventId: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!env.POSTHOG_PROJECT_TOKEN) return null;
    const eventId = args.eventId ?? newDeliveryId();
    const delivery = await deliverAccountEvent(ctx, {
      event: "notification_sent",
      distinctId: args.userId,
      deliveryId: eventId,
      timestamp: args.sentAt,
      properties: {
        $process_person_profile: false,
        notification_id: args.notificationId,
        notification_kind: args.kind,
        item_count: args.itemCount,
        delivered: args.delivered,
        analytics_version: 1,
      },
    });
    if (delivery.status === "owner_unavailable") return null;
    if (delivery.status === "delivered") return null;
    if (delivery.status === "rejected") {
      logEvent("warn", "notification_telemetry_rejected", {
        status: delivery.httpStatus,
      });
      return null;
    }
    const attempt = args.attempt ?? 0;
    const retried = await scheduleCaptureRetry(
      attempt,
      MAX_NOTIFICATION_ATTEMPTS,
      (delayMs, nextAttempt) =>
        ctx.scheduler.runAfter(
          delayMs,
          internal.analytics.captureNotification,
          {
            ...args,
            attempt: nextAttempt,
            eventId,
          },
        ),
    );
    if (!retried) {
      logEvent("warn", "notification_telemetry_delivery_failed", {
        attempts: attempt + 1,
      });
    }
    return null;
  },
});
