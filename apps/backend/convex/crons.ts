import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval(
  "cleanup unattached storage",
  { hours: 24 },
  internal.items.cleanupOrphanStorage,
  {},
);

crons.cron(
  "sweep all unattached storage",
  "30 3 * * 0",
  internal.items.cleanupOrphanStorage,
  { full: true },
);

crons.interval(
  "retry refund consent sync",
  { minutes: 1 },
  internal.legalConsent.retry,
  {},
);

crons.interval(
  "cleanup stale image imports",
  { hours: 6 },
  internal.items.cleanupStaleImageImports,
  {},
);

crons.interval(
  "fail stale processing items",
  { minutes: 10 },
  internal.items.failStaleProcessingItems,
  {},
);

crons.interval(
  "retry waitlist resend sync",
  { hours: 1 },
  internal.waitlist.retryFailedResendSyncs,
  {},
);

crons.interval(
  "retry feedback inbox delivery",
  { hours: 1 },
  internal.feedback.retryFailedDeliveries,
  {},
);

crons.interval(
  "purge expired plan vote links",
  { hours: 24 },
  internal.planShares.purgeExpiredPlanShares,
  {},
);

crons.interval(
  "prepare weekly shelves",
  { hours: 1 },
  internal.notifications.prepareDueWeeklyDigests,
  {},
);

crons.interval(
  "prepare save reminders",
  { hours: 1 },
  internal.notifications.prepareDueSaveReminders,
  {},
);

crons.interval(
  "prepare trip eve reminders",
  { hours: 1 },
  internal.notifications.prepareDueTripEves,
  {},
);

crons.interval(
  "recover notification deliveries",
  { minutes: 5 },
  internal.notificationDelivery.recover,
  {},
);

crons.interval(
  "purge expired payment receipts",
  { hours: 24 },
  internal.paymentTelemetry.purgeExpiredReceipts,
  {},
);

crons.interval(
  "recover expired subscriptions",
  { minutes: 1 },
  internal.subscriptions.recoverExpiredSubscriptions,
  {},
);

crons.interval(
  "confirm legacy unsynced waitlist requests",
  { hours: 1 },
  internal.waitlist.requestLegacyConfirmations,
  {},
);

crons.interval(
  "retry failed city photos",
  { hours: 24 },
  internal.cityPhotos.recoverStale,
  {},
);

crons.interval(
  "resume stalled invite grants",
  { hours: 6 },
  internal.invites.resumeStalledGrants,
  {},
);

crons.interval(
  "recover save place links",
  { minutes: 10 },
  internal.savePlaceLinks.recover,
  {},
);

crons.interval(
  "sweep restricted venues",
  { hours: 24 },
  internal.savePlaceLinks.sweepVenues,
  {},
);

crons.interval(
  "sweep save latencies",
  { hours: 24 },
  internal.savePlaceBackfill.sweepLatencies,
  {},
);

crons.interval(
  "audit save place links",
  { hours: 24 },
  internal.savePlaceLinks.audit,
  {},
);

export default crons;
