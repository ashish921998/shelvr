import {
  DAY,
  HOUR,
  MINUTE,
  RateLimiter,
  type RunMutationCtx,
} from "@convex-dev/rate-limiter";
import { ConvexError } from "convex/values";
import { components } from "../_generated/api";

const limiter = new RateLimiter(components.rateLimiter, {
  requestBodyIp: { kind: "token bucket", rate: 60, period: HOUR, capacity: 12 },
  requestBodyGlobal: {
    kind: "token bucket",
    rate: 300,
    period: MINUTE,
    capacity: 100,
  },
  imageBegin: { kind: "token bucket", rate: 120, period: HOUR, capacity: 30 },
  imageUpload: { kind: "token bucket", rate: 120, period: HOUR, capacity: 30 },
  shareProgress: {
    kind: "token bucket",
    rate: 120,
    period: MINUTE,
    capacity: 80,
  },
  captureBody: { kind: "token bucket", rate: 240, period: HOUR, capacity: 60 },
  itemCreate: { kind: "token bucket", rate: 120, period: HOUR, capacity: 30 },
  reprocessItem: { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  recommendSpace: {
    kind: "token bucket",
    rate: 30,
    period: HOUR,
    capacity: 10,
  },
  supportMessage: {
    kind: "token bucket",
    rate: 60,
    period: HOUR,
    capacity: 20,
  },
  makePlan: { kind: "token bucket", rate: 20, period: HOUR, capacity: 8 },
  datePlanSave: { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  createTripPlan: {
    kind: "token bucket",
    rate: 10,
    period: HOUR,
    capacity: 5,
  },
  // Every drag, remove, add and rename is one write; this only stops a runaway client.
  tripEdit: { kind: "token bucket", rate: 600, period: HOUR, capacity: 120 },
  tripPlaceSearch: {
    kind: "token bucket",
    rate: 120,
    period: HOUR,
    capacity: 30,
  },
  tripCitySearch: {
    kind: "token bucket",
    rate: 120,
    period: HOUR,
    capacity: 30,
  },
  sharedListCreate: {
    kind: "token bucket",
    rate: 10,
    period: HOUR,
    capacity: 5,
  },
  sharedListJoin: { kind: "token bucket", rate: 20, period: HOUR, capacity: 8 },
  sharedListEdit: {
    kind: "token bucket",
    rate: 600,
    period: HOUR,
    capacity: 120,
  },
  sharedListSearch: {
    kind: "token bucket",
    rate: 120,
    period: HOUR,
    capacity: 30,
  },
  videoTranscript: {
    kind: "token bucket",
    rate: 20,
    period: DAY,
    capacity: 50,
  },
  tikTokCaption: {
    kind: "token bucket",
    rate: 50,
    period: DAY,
    capacity: 25,
  },
  videoTranscriptGlobal: {
    kind: "token bucket",
    rate: 2000,
    period: DAY,
    capacity: 200,
  },
  placeVisit: {
    kind: "token bucket",
    rate: 600,
    period: HOUR,
    capacity: 200,
  },
  placeVisitClear: {
    kind: "token bucket",
    rate: 600,
    period: HOUR,
    capacity: 200,
  },
  placeVisitBatch: {
    kind: "token bucket",
    rate: 120,
    period: HOUR,
    capacity: 60,
  },
  visitCountryGlobal: {
    kind: "token bucket",
    rate: 400,
    period: HOUR,
    capacity: 100,
  },
  cityStampEdit: {
    kind: "token bucket",
    rate: 240,
    period: HOUR,
    capacity: 60,
  },
  purchaseSync: { kind: "token bucket", rate: 10, period: HOUR, capacity: 5 },
  planShare: { kind: "token bucket", rate: 20, period: HOUR, capacity: 8 },
  passportShare: { kind: "token bucket", rate: 10, period: HOUR, capacity: 5 },
  friendPlaceSave: {
    kind: "token bucket",
    rate: 200,
    period: HOUR,
    capacity: 100,
  },
  planVoteIp: { kind: "token bucket", rate: 120, period: HOUR, capacity: 60 },
  planVoterSlot: { kind: "token bucket", rate: 8, period: DAY, capacity: 8 },
  planVoteGlobal: {
    kind: "token bucket",
    rate: 600,
    period: MINUTE,
    capacity: 200,
  },
  demoRetry: { kind: "token bucket", rate: 4, period: HOUR, capacity: 3 },
  waitlistJoin: { kind: "token bucket", rate: 2, period: DAY, capacity: 2 },
  waitlistJoinIp: { kind: "token bucket", rate: 20, period: HOUR, capacity: 8 },
  waitlistJoinGlobal: {
    kind: "token bucket",
    rate: 300,
    period: MINUTE,
    capacity: 100,
  },
  inviteRedeem: { kind: "token bucket", rate: 10, period: DAY, capacity: 5 },
  feedbackSubmit: { kind: "token bucket", rate: 6, period: DAY, capacity: 3 },
  oracleIp: { kind: "token bucket", rate: 10, period: HOUR, capacity: 4 },
  reelPlacesIp: { kind: "token bucket", rate: 20, period: HOUR, capacity: 8 },
  reelPlacesGlobal: {
    kind: "token bucket",
    rate: 60,
    period: MINUTE,
    capacity: 30,
  },
  reelPlacesCaption: {
    kind: "token bucket",
    rate: 200,
    period: DAY,
    capacity: 50,
  },
  officialSite: { kind: "token bucket", rate: 6, period: MINUTE, capacity: 3 },
  officialSiteGlobal: {
    kind: "token bucket",
    rate: 30,
    period: MINUTE,
    capacity: 10,
  },
  oracleGlobal: {
    kind: "token bucket",
    rate: 120,
    period: MINUTE,
    capacity: 40,
  },
});

type LimitName = keyof NonNullable<typeof limiter.limits>;

export const rateLimiter = {
  check: limiter.check.bind(limiter),
  getValue: limiter.getValue.bind(limiter),
  // Convex Cloud drops a ConvexError's data when a component throws it.
  async limit(
    ctx: RunMutationCtx,
    name: LimitName,
    options: { key?: string; count?: number; throws?: boolean } = {},
  ) {
    const { throws, ...rest } = options;
    const status = await limiter.limit(ctx, name, rest);
    if (throws && !status.ok) {
      const { retryAfter } = status;
      throw new ConvexError({ kind: "RateLimited", name, retryAfter });
    }
    return status;
  },
};
