import { authTables } from "@convex-dev/auth/server";
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import {
  nativeKindValidator,
  recipientValidator,
} from "./model/notificationFields";
import {
  articleMediaValidator,
  cuisineValidator,
  enrichmentValidator,
  failureReasonValidator,
  intentValidator,
  placeKindValidator,
  confirmedPlacesValidator,
  placePinsValidator,
  placeCuisinesValidator,
  placeLocationsValidator,
  postMediaValidator,
} from "./model/itemFields";
import {
  latencyStageValidator,
  latencyWatchValidator,
  linkRunPassValidator,
  linkRunPauseValidator,
  linkRunStateValidator,
} from "./model/linkRunFields";
import { reverifyRunFields } from "./model/reverifyRunFields";
import {
  matchedByValidator,
  matchReviewReasonValidator,
  provenanceSourceValidator,
  providerValidator,
  refStateValidator,
} from "./model/placeRefFields";
import {
  mergeStateValidator,
  movedIdValidator,
  providerIdValidator,
  idChoiceValidator,
  reviewChoiceValidator,
} from "./model/placeMergeFields";
import {
  cancelSurveyOutcomeValidator,
  cancelSurveyReasonValidator,
} from "./model/cancelSurveyFields";
import {
  feedbackDeliveryStatusValidator,
  feedbackPlatformValidator,
  feedbackStoredSurfaceValidator,
} from "./model/feedbackFields";
import {
  tripDayValidator,
  tripPaceValidator,
  tripSlotValidator,
  tripStopValidator,
} from "./model/trip";
import {
  tripInterestValidator,
  tripStayValidator,
  tripStopSourceValidator,
} from "./model/tripPlan";
import {
  dateKindValidator,
  savedDateStopValidator,
  savedDateTimeValidator,
} from "./model/datePlan";
import { importStateValidator } from "./model/importRun";
import { coverageValidator, openProviderValidator } from "./model/openDataset";
import { placeDetailValidators } from "./model/placeDetailsFields";
import {
  visibilityActionValidator,
  visibilityOutcomeValidator,
  visibilityStateValidator,
} from "./model/placeVisibilityFields";
import { visitSpotValidator } from "./model/placeVisits";

export default defineSchema({
  ...authTables,

  users: defineTable({
    ...authTables.users.validator.fields,
    appleRefreshToken: v.optional(v.string()),
    deleting: v.optional(v.boolean()),
    cityStampsClaimedAt: v.optional(v.number()),
    emailKey: v.optional(v.string()),
    inviteRedeemedAt: v.optional(v.number()),
  })
    .index("email", ["email"])
    .index("phone", ["phone"])
    .index("by_email_key", ["emailKey"])
    .index("by_is_anonymous", ["isAnonymous"]),

  appleTokens: defineTable({
    userId: v.id("users"),
    refreshToken: v.string(),
    clientId: v.optional(v.string()),
    updatedAt: v.number(),
  }).index("by_user", ["userId"]),

  detachedAppleTokens: defineTable({
    refreshToken: v.string(),
    createdAt: v.number(),
  }),

  aiConsents: defineTable({
    userId: v.string(),
    status: v.union(v.literal("granted"), v.literal("declined")),
    version: v.number(),
    updatedAt: v.number(),
  }).index("by_user", ["userId"]),

  legalConsents: defineTable({
    userId: v.id("users"),
    reviewedVersion: v.string(),
    acceptedVersion: v.optional(v.string()),
    acceptedAt: v.optional(v.number()),
    refundSharing: v.boolean(),
    changedAt: v.number(),
    revision: v.optional(v.number()),
    deleting: v.optional(v.boolean()),
    syncState: v.union(
      v.literal("pending"),
      v.literal("syncing"),
      v.literal("synced"),
      v.literal("failed"),
    ),
    nextSyncAt: v.number(),
    attempts: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_syncState_and_nextSyncAt", ["syncState", "nextSyncAt"]),

  paymentAnalyticsReceipts: defineTable({ eventId: v.string() }).index(
    "by_event",
    ["eventId"],
  ),

  places: defineTable({
    name: v.string(),
    searchName: v.optional(v.string()),
    city: v.string(),
    lat: v.number(),
    lng: v.number(),
    appleId: v.optional(v.string()),
    overtureId: v.optional(v.string()),
    source: v.optional(v.literal("overture")),
    category: v.optional(v.string()),
    cuisine: v.optional(cuisineValidator),
    kind: v.optional(placeKindValidator),
    features: v.optional(v.array(v.string())),
    sources: v.optional(v.array(v.object({ url: v.string() }))),
    status: v.union(
      v.literal("live"),
      v.literal("hidden"),
      v.literal("catalog"),
    ),
    addedAt: v.number(),
    slug: v.optional(v.string()),
    aliases: v.optional(v.array(v.string())),
    brandKey: v.optional(v.string()),
    mergedInto: v.optional(v.id("places")),
    address: v.optional(v.string()),
    neighborhood: v.optional(v.string()),
    region: v.optional(v.string()),
    countryCode: v.optional(v.string()),
    postalCode: v.optional(v.string()),
    timezone: v.optional(v.string()),
    cityId: v.optional(v.id("cities")),
    type: v.optional(v.string()),
    sourceType: v.optional(v.string()),
    cuisines: v.optional(v.array(v.string())),
    emoji: v.optional(v.string()),
    priceLevel: v.optional(v.number()),
    verification: v.optional(
      v.union(v.literal("matched"), v.literal("editor")),
    ),
    verifiedAt: v.optional(v.number()),
    operatingStatus: v.optional(
      v.union(
        v.literal("open"),
        v.literal("temporarily_closed"),
        v.literal("closed"),
      ),
    ),
    pickedAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
    importRunId: v.optional(v.id("placeImportRuns")),
    hiddenBy: v.optional(v.id("placeVisibilityOperations")),
  })
    .index("by_status", ["status"])
    .index("by_import_run_id", ["importRunId"])
    .index("by_apple_id", ["appleId"])
    .index("by_overture_id", ["overtureId"])
    .index("by_city_and_name_and_lat", ["city", "name", "lat"])
    .index("by_slug", { fields: ["slug"] })
    .index("by_city_id_and_type", { fields: ["cityId", "type"] })
    .index("by_city_id_and_picked_at", {
      fields: ["cityId", "pickedAt"],
    })
    .index("by_brand_key", { fields: ["brandKey"] })
    .index("by_merged_into", { fields: ["mergedInto"] })
    .index("by_search_name_and_lat", ["searchName", "lat"])
    .index("by_search_name_and_apple_id", ["searchName", "appleId"])
    .searchIndex("search_name", {
      searchField: "name",
      filterFields: ["status", "searchName"],
    })
    .searchIndex("search_folded_name", {
      searchField: "searchName",
      filterFields: ["status"],
    })
    .searchIndex("search_folded_name_by_city", {
      searchField: "searchName",
      filterFields: ["status", "cityId"],
    }),

  cities: defineTable({
    name: v.string(),
    region: v.optional(v.string()),
    regionCode: v.optional(v.string()),
    countryCode: v.string(),
    lat: v.number(),
    lng: v.number(),
    timezone: v.string(),
    slug: v.optional(v.string()),
    wikidataId: v.optional(v.string()),
    mergedInto: v.optional(v.id("cities")),
    addedAt: v.number(),
  })
    .index("by_slug", ["slug"])
    .index("by_wikidata_id", ["wikidataId"]),

  cityNames: defineTable({
    cityId: v.id("cities"),
    name: v.string(),
    folded: v.string(),
    countryCode: v.string(),
    locale: v.optional(v.string()),
  })
    .index("by_folded_and_country_code", ["folded", "countryCode"])
    .index("by_city_id", ["cityId"]),

  placeProviderRefs: defineTable({
    placeId: v.id("places"),
    provider: providerValidator,
    ref: v.string(),
    state: refStateValidator,
    matchedBy: matchedByValidator,
    matchedAt: v.number(),
    checkedAt: v.optional(v.number()),
    newestRelease: v.optional(v.number()),
  })
    .index("by_provider_and_ref", ["provider", "ref"])
    .index("by_place_and_provider", ["placeId", "provider"])
    .index("by_matched_at", ["matchedAt"]),

  placeFieldSources: defineTable({
    placeId: v.id("places"),
    field: v.string(),
    source: provenanceSourceValidator,
    sourceUrl: v.optional(v.string()),
    confidence: v.optional(v.number()),
    observedAt: v.number(),
    refreshAt: v.optional(v.number()),
    expiresAt: v.optional(v.number()),
    expiringKeys: v.optional(v.array(v.string())),
    locked: v.optional(v.literal(true)),
    draft: v.optional(v.array(v.string())),
    summary: v.optional(v.string()),
  })
    .index("by_place_and_field", ["placeId", "field"])
    .index("by_refresh_at", ["refreshAt"])
    .index("by_expires_at", ["expiresAt"]),

  placeFieldExpirations: defineTable({
    placeId: v.id("places"),
    field: v.string(),
    source: provenanceSourceValidator,
    observedAt: v.number(),
  }).index("by_place_and_field_and_source", ["placeId", "field", "source"]),

  placeMatchReviews: defineTable({
    reason: matchReviewReasonValidator,
    placeIds: v.array(v.id("places")),
    provider: v.optional(providerValidator),
    ref: v.optional(v.string()),
    name: v.optional(v.string()),
    city: v.optional(v.string()),
    searchName: v.optional(v.string()),
    lat: v.optional(v.number()),
    lng: v.optional(v.number()),
    field: v.optional(v.string()),
    placeId: v.optional(v.id("places")),
    existingSource: v.optional(provenanceSourceValidator),
    proposedSource: v.optional(provenanceSourceValidator),
    proposedRef: v.optional(v.string()),
    countryCode: v.optional(v.string()),
    region: v.optional(v.string()),
    kind: v.optional(placeKindValidator),
    sourceUrl: v.optional(v.string()),
    currentValue: v.optional(v.string()),
    proposedValue: v.optional(v.string()),
    proposedObservedAt: v.optional(v.number()),
    lastSeenAt: v.optional(v.number()),
    proposedExpiresAt: v.optional(v.number()),
    status: v.union(
      v.literal("open"),
      v.literal("resolved"),
      v.literal("dismissed"),
    ),
    createdAt: v.number(),
    resolvedAt: v.optional(v.number()),
  })
    .index("by_status_and_created_at", ["status", "createdAt"])
    .index("by_proposed_expires_at", ["proposedExpiresAt"])
    .index("by_provider_and_ref_and_status", ["provider", "ref", "status"])
    .index("by_place_and_field_and_status", ["placeId", "field", "status"]),

  placeDetails: defineTable(
    v
      .object(placeDetailValidators)
      .partial()
      .extend({ placeId: v.id("places"), updatedAt: v.number() }),
  ).index("by_place", ["placeId"]),

  placeImportRuns: defineTable({
    provider: openProviderValidator,
    release: v.string(),
    observedAt: v.number(),
    checksum: v.string(),
    coverage: coverageValidator,
    batches: v.number(),
    records: v.number(),
    unidentified: v.number(),
    state: importStateValidator,
    nextBatch: v.number(),
    nextRecord: v.number(),
    nextDigest: v.string(),
    reviewCursor: v.optional(v.string()),
    dismissedReviews: v.number(),
    counts: v.record(v.string(), v.record(v.string(), v.number())),
    failure: v.optional(v.object({ batch: v.number(), at: v.number() })),
    startedAt: v.number(),
    updatedAt: v.number(),
    finishedAt: v.optional(v.number()),
  }).index("by_provider_and_state_and_observed_at", [
    "provider",
    "state",
    "observedAt",
  ]),

  placeVisibilityOperations: defineTable({
    action: visibilityActionValidator,
    placeIds: v.optional(v.array(v.id("places"))),
    runId: v.optional(v.id("placeImportRuns")),
    restores: v.optional(v.id("placeVisibilityOperations")),
    reason: v.string(),
    confirmation: v.string(),
    state: visibilityStateValidator,
    digest: v.string(),
    cursor: v.optional(v.string()),
    planned: v.record(v.string(), v.number()),
    results: v.record(v.string(), v.number()),
    restored: v.number(),
    startedAt: v.number(),
    updatedAt: v.number(),
    finishedAt: v.optional(v.number()),
  })
    .index("by_state", ["state"])
    .index("by_confirmation", ["confirmation"])
    .index("by_run_id", ["runId"])
    .index("by_restores", ["restores"]),

  placeVisibilityChanges: defineTable({
    operationId: v.id("placeVisibilityOperations"),
    placeId: v.id("places"),
    outcome: visibilityOutcomeValidator,
  })
    .index("by_operation_id_and_outcome", ["operationId", "outcome"])
    .index("by_operation_id_and_place_id", ["operationId", "placeId"])
    .index("by_place_id_and_outcome", ["placeId", "outcome"])
    .index("by_place_id", ["placeId"]),

  placeVisibilityChecks: defineTable({
    operationId: v.id("placeVisibilityOperations"),
    placeId: v.id("places"),
    updatedAt: v.optional(v.number()),
  }).index("by_operation_id_and_place_id", ["operationId", "placeId"]),

  placeSelections: defineTable({
    placeId: v.id("places"),
    cityId: v.id("cities"),
    approved: v.boolean(),
    approvedAt: v.optional(v.number()),
    pickedAt: v.optional(v.number()),
    vibes: v.array(v.string()),
    occasions: v.array(v.string()),
    groups: v.array(v.string()),
    dayparts: v.array(v.string()),
    updatedAt: v.number(),
  })
    .index("by_place_id", ["placeId"])
    .index("by_city_id_and_approved_and_picked_at", [
      "cityId",
      "approved",
      "pickedAt",
    ]),

  placeReviewDecisions: defineTable({
    reviewId: v.id("placeMatchReviews"),
    closedReviewIds: v.array(v.id("placeMatchReviews")),
    provider: providerValidator,
    ref: v.string(),
    choice: reviewChoiceValidator,
    id: v.optional(idChoiceValidator),
    placeId: v.id("places"),
    refState: refStateValidator,
    replacedRefs: v.array(v.string()),
    consideredIds: v.array(v.id("places")),
    lat: v.number(),
    lng: v.number(),
    observedAt: v.number(),
    reason: v.string(),
    confirmation: v.string(),
    decidedAt: v.number(),
  })
    .index("by_provider_and_ref", ["provider", "ref"])
    .index("by_review_id", ["reviewId"])
    .index("by_place_id", ["placeId"])
    .index("by_confirmation", ["confirmation"]),

  placeMerges: defineTable({
    survivorId: v.id("places"),
    loserId: v.id("places"),
    keep: v.array(providerIdValidator),
    reason: v.string(),
    confirmation: v.string(),
    state: mergeStateValidator,
    moved: v.array(movedIdValidator),
    replaced: v.array(providerIdValidator),
    redirects: v.array(v.id("places")),
    linkSource: v.number(),
    cursor: v.optional(v.string()),
    results: v.record(v.string(), v.number()),
    startedAt: v.number(),
    updatedAt: v.number(),
    finishedAt: v.optional(v.number()),
  })
    .index("by_state", ["state"])
    .index("by_survivor_id", ["survivorId"])
    .index("by_loser_id", ["loserId"])
    .index("by_confirmation", ["confirmation"]),

  placeRemovals: defineTable({
    userId: v.string(),
    name: v.string(),
    city: v.string(),
    lat: v.number(),
    lng: v.number(),
    appleId: v.optional(v.string()),
  }).index("by_user", ["userId"]),

  items: defineTable({
    userId: v.string(),
    fixtureKey: v.optional(v.string()),
    type: v.union(v.literal("image"), v.literal("link"), v.literal("note")),
    status: v.union(
      v.literal("processing"),
      v.literal("ready"),
      v.literal("failed"),
    ),
    title: v.optional(v.string()),
    titleSource: v.optional(v.literal("user")),
    description: v.optional(v.string()),
    url: v.optional(v.string()),
    storageId: v.optional(v.id("_storage")),
    aspectRatio: v.optional(v.number()),
    capturedAt: v.optional(v.number()),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
    placePins: v.optional(placePinsValidator),
    placesEdited: v.optional(v.boolean()),
    ambiguousShareKeys: v.optional(
      v.union(v.array(v.string()), v.literal("all")),
    ),
    confirmedPlaces: v.optional(confirmedPlacesValidator),
    isSticker: v.optional(v.boolean()),
    tags: v.array(v.string()),
    content: v.optional(v.string()),
    siteName: v.optional(v.string()),
    author: v.optional(v.string()),
    heroImageUrl: v.optional(v.string()),
    media: v.optional(v.array(postMediaValidator)),
    articleMedia: v.optional(v.array(articleMediaValidator)),
    note: v.optional(v.string()),
    intents: v.optional(v.array(intentValidator)),
    cities: v.optional(v.array(v.string())),
    places: v.optional(v.array(v.string())),
    placeCountries: v.optional(v.array(v.string())),
    placeLocations: v.optional(placeLocationsValidator),
    placeCuisines: v.optional(placeCuisinesValidator),
    /** True once a run has read the video's speech for places; a rerun then reads it no more. */
    placesHeard: v.optional(v.boolean()),
    products: v.optional(
      v.array(
        v.object({
          title: v.string(),
          url: v.string(),
          price: v.optional(v.string()),
          merchant: v.optional(v.string()),
          thumbnailUrl: v.optional(v.string()),
        }),
      ),
    ),
    productsStatus: v.optional(
      v.union(
        v.literal("searching"),
        v.literal("ready"),
        v.literal("failed"),
        v.literal("unavailable"),
      ),
    ),
    productsSearchStartedAt: v.optional(v.number()),
    failureReason: v.optional(failureReasonValidator),
    enrichment: v.optional(enrichmentValidator),
    stepFailed: v.optional(v.boolean()),
    processingRunId: v.optional(v.string()),
    processingStartedAt: v.optional(v.number()),
    searchText: v.string(),
  })
    .index("by_user", ["userId"])
    .index("by_user_and_type", ["userId", "type"])
    .index("by_user_and_url", ["userId", "url"])
    .index("by_user_and_status", ["userId", "status"])
    .index("by_status_and_processingStartedAt", [
      "status",
      "processingStartedAt",
    ])
    .index("by_storage", ["storageId"])
    .searchIndex("search_text", {
      searchField: "searchText",
      filterFields: ["userId"],
    }),

  savePlaces: defineTable({
    userId: v.string(),
    itemId: v.id("items"),
    savedAt: v.number(),
    tags: v.array(v.string()),
    cities: v.optional(v.array(v.string())),
    places: v.optional(v.array(v.string())),
    intents: v.optional(v.array(intentValidator)),
    placePins: v.optional(placePinsValidator),
    storageId: v.optional(v.id("_storage")),
    heroImageUrl: v.optional(v.string()),
    type: v.optional(
      v.union(v.literal("image"), v.literal("link"), v.literal("note")),
    ),
    title: v.optional(v.string()),
    url: v.optional(v.string()),
    siteName: v.optional(v.string()),
    author: v.optional(v.string()),
  })
    .index("by_user_and_savedAt", ["userId", "savedAt"])
    .index("by_item", ["itemId"]),

  savePlaceLinks: defineTable({
    userId: v.id("users"),
    itemId: v.id("items"),
    savedAt: v.number(),
    key: v.string(),
    order: v.number(),
    name: v.string(),
    aliases: v.optional(v.array(v.string())),
    pinName: v.optional(v.string()),
    city: v.optional(v.string()),
    point: v.optional(v.object({ lat: v.number(), lng: v.number() })),
    appleId: v.optional(v.string()),
    category: v.optional(v.string()),
    cuisine: v.optional(cuisineValidator),
    corrected: v.boolean(),
    sources: v.array(
      v.object({
        kind: v.union(v.literal("name"), v.literal("pin"), v.literal("intent")),
        index: v.number(),
      }),
    ),
    placeId: v.optional(v.id("places")),
    restrictedVenueId: v.optional(v.id("restrictedVenues")),
    matchedRef: v.optional(
      v.object({ provider: providerValidator, ref: v.string() }),
    ),
    resolution: v.union(
      v.literal("matched"),
      v.literal("candidate"),
      v.literal("ambiguous"),
      v.literal("missing_id"),
      v.literal("name_only"),
      v.literal("excluded"),
    ),
    reason: v.optional(v.string()),
    mappingVersion: v.number(),
    resolvedAt: v.number(),
  })
    .index("by_item_and_key", ["itemId", "key"])
    .index("by_user_and_saved_at", ["userId", "savedAt"])
    .index("by_place_and_user", ["placeId", "userId"])
    .index("by_restricted_venue", ["restrictedVenueId"])
    .index("by_apple_id_and_resolution", ["appleId", "resolution"])
    .index("by_resolution_and_apple_id", ["resolution", "appleId"]),

  restrictedVenues: defineTable({
    provider: providerValidator,
    ref: v.string(),
  }).index("by_provider_and_ref", ["provider", "ref"]),

  savePlaceLinkJobs: defineTable({
    itemId: v.id("items"),
    attempts: v.number(),
    nextAttemptAt: v.optional(v.number()),
  })
    .index("by_item", ["itemId"])
    .index("by_next_attempt_at", ["nextAttemptAt"]),

  savePlaceLinkRuns: defineTable({
    state: linkRunStateValidator,
    pause: v.optional(linkRunPauseValidator),
    error: v.optional(v.string()),
    batchSize: v.number(),
    step: v.number(),
    cursor: v.optional(v.string()),
    until: v.number(),
    passes: v.array(linkRunPassValidator),
    watch: latencyWatchValidator,
    startedAt: v.number(),
    updatedAt: v.number(),
    finishedAt: v.optional(v.number()),
  }).index("by_state", ["state"]),

  savePlaceReverifyRuns: defineTable({
    ...reverifyRunFields,
    partial: v.optional(
      v.object({ created: v.number(), position: v.number() }),
    ),
    step: v.number(),
    until: v.number(),
    cursor: v.optional(v.string()),
  }).index("by_state", ["state"]),

  saveLatencies: defineTable({
    stage: latencyStageValidator,
    ms: v.number(),
    measuredAt: v.number(),
  }).index("by_stage_and_measured_at", ["stage", "measuredAt"]),

  spaces: defineTable({
    userId: v.string(),
    fixtureKey: v.optional(v.string()),
    name: v.string(),
    description: v.optional(v.string()),
    dynamic: v.optional(v.boolean()),
    autoFile: v.optional(v.boolean()),
    autoFileSince: v.optional(v.number()),
    savedCount: v.optional(v.number()),
    suggestedCount: v.optional(v.number()),
    previewItemIds: v.optional(v.array(v.id("items"))),
    suggestedPreviewItemIds: v.optional(v.array(v.id("items"))),
  })
    .index("by_user", ["userId"])
    .index("by_user_and_name", ["userId", "name"]),

  spaceItems: defineTable({
    userId: v.string(),
    spaceId: v.id("spaces"),
    itemId: v.id("items"),
    status: v.optional(
      v.union(
        v.literal("suggested"),
        v.literal("saved"),
        v.literal("dismissed"),
      ),
    ),
    intents: v.optional(v.array(intentValidator)),
    savedAt: v.optional(v.number()),
  })
    .index("by_item", ["itemId"])
    .index("by_item_and_space", ["itemId", "spaceId"])
    .index("by_user", ["userId"]),

  itemOperations: defineTable({
    shareCredential: v.optional(v.id("captureTokens")),
    sharePreview: v.optional(
      v.object({ runId: v.string(), names: v.array(v.string()) }),
    ),
    userId: v.string(),
    operationId: v.string(),
    kind: v.union(v.literal("image"), v.literal("link"), v.literal("note")),
    status: v.union(v.literal("pending"), v.literal("complete")),
    storageId: v.optional(v.id("_storage")),
    itemId: v.optional(v.id("items")),
    uploadUrl: v.optional(v.string()),
    uploadUrlIssuedAt: v.optional(v.number()),
    uploadTokenHash: v.optional(v.string()),
    uploadClaimedAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_user_operation", ["userId", "operationId"])
    .index("by_user_and_kind_and_status", ["userId", "kind", "status"])
    .index("by_upload_token_hash", ["uploadTokenHash"])
    .index("by_item", ["itemId"])
    .index("by_storage", ["storageId"])
    .index("by_kind_status_updated", ["kind", "status", "updatedAt"]),

  subscriptions: defineTable({
    userId: v.string(),
    status: v.union(
      v.literal("trialing"),
      v.literal("pro"),
      v.literal("lapsed"),
      v.literal("lifetime"),
    ),
    expiresAt: v.number(),
    productId: v.optional(v.string()),
    eventTimestampMs: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_status_and_expiresAt", ["status", "expiresAt"]),

  cancelSurveys: defineTable({
    userId: v.string(),
    askedAt: v.number(),
    outcome: v.optional(cancelSurveyOutcomeValidator),
    reason: v.optional(cancelSurveyReasonValidator),
    respondedAt: v.optional(v.number()),
  }).index("by_user", ["userId"]),

  feedbackSubmissions: defineTable({
    userId: v.string(),
    message: v.string(),
    surface: feedbackStoredSurfaceValidator,
    platform: v.optional(feedbackPlatformValidator),
    appVersion: v.optional(v.string()),
    buildVariant: v.optional(v.string()),
    status: feedbackDeliveryStatusValidator,
    attempts: v.number(),
    deliveryError: v.optional(v.string()),
    deliveredAt: v.optional(v.number()),
    deliveryLeaseUntil: v.optional(v.number()),
    deliveryRequest: v.optional(
      v.object({ key: v.string(), body: v.string(), startedAt: v.number() }),
    ),
  })
    .index("by_user", ["userId"])
    .index("by_status_attempts", ["status", "attempts"]),

  notificationDevices: defineTable({
    userId: v.string(),
    locale: v.optional(v.string()),
    token: v.string(),
    platform: v.union(v.literal("ios"), v.literal("android")),
    installSecretHash: v.optional(v.string()),
    registrationId: v.optional(v.string()),
    nativeToken: v.optional(v.string()),
    nativeKind: v.optional(nativeKindValidator),
    enabled: v.boolean(),
    lastSeenAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_and_enabled", ["userId", "enabled"])
    .index("by_token", ["token"])
    .index("by_installSecretHash_and_enabled", [
      "installSecretHash",
      "enabled",
    ]),

  pushProviderTokens: defineTable({
    provider: v.union(v.literal("apns"), v.literal("fcm")),
    keyId: v.string(),
    token: v.string(),
    issuedAt: v.number(),
    expiresAt: v.number(),
  }).index("by_provider", ["provider"]),

  notificationPreferences: defineTable({
    userId: v.string(),
    weeklyShelfEnabled: v.boolean(),
    nextDigestAt: v.number(),
    timezone: v.optional(v.string()),
    remindersEnabled: v.optional(v.boolean()),
    nextReminderAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_enabled_and_next_digest_at", [
      "weeklyShelfEnabled",
      "nextDigestAt",
    ])
    .index("by_next_reminder_at", ["nextReminderAt"]),

  itemReads: defineTable({
    userId: v.string(),
    itemId: v.id("items"),
    firstOpenedAt: v.number(),
    lastOpenedAt: v.number(),
  })
    .index("by_user_and_item", ["userId", "itemId"])
    .index("by_user", ["userId"])
    .index("by_item", ["itemId"]),

  placeVisits: defineTable({
    userId: v.string(),
    key: v.string(),
    name: v.string(),
    itemId: v.optional(v.id("items")),
    listPlaceId: v.optional(v.id("sharedListPlaces")),
    visitedAt: v.number(),
    spots: v.optional(v.array(visitSpotValidator)),
    stampPlaces: v.optional(
      v.array(
        v.object({
          lat: v.number(),
          lng: v.number(),
          city: v.optional(v.string()),
          countryCode: v.optional(v.string()),
          listPlaceId: v.optional(v.id("sharedListPlaces")),
          alsoListPlaceIds: v.optional(v.array(v.id("sharedListPlaces"))),
        }),
      ),
    ),
    backfilled: v.optional(v.boolean()),
  })
    .index("by_user_and_key", ["userId", "key"])
    .index("by_user_and_visited", ["userId", "visitedAt"]),

  cityStamps: defineTable({
    userId: v.id("users"),
    city: v.string(),
    country: v.string(),
    stampedAt: v.number(),
  }).index("by_user_and_city", ["userId", "city"]),

  cityPhotoRequests: defineTable({
    key: v.string(),
    userId: v.string(),
    itemId: v.id("items"),
  })
    .index("by_key", ["key"])
    .index("by_user", ["userId"]),

  cityPhotos: defineTable({
    key: v.string(),
    city: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("found"),
      v.literal("missing"),
      v.literal("failed"),
    ),
    url: v.optional(v.string()),
    file: v.optional(v.string()),
    checkedAt: v.number(),
  })
    .index("by_key", ["key"])
    .index("by_status_and_checkedAt", ["status", "checkedAt"]),

  passportShares: defineTable({
    token: v.string(),
    userId: v.string(),
  })
    .index("by_token", ["token"])
    .index("by_user", ["userId"]),

  planShares: defineTable({
    token: v.string(),
    userId: v.string(),
    spaceId: v.id("spaces"),
    city: v.optional(v.string()),
    places: v.array(
      v.object({
        key: v.string(),
        name: v.string(),
        area: v.optional(v.string()),
        why: v.string(),
        itemId: v.id("items"),
      }),
    ),
    expiresAt: v.number(),
  })
    .index("by_token", ["token"])
    .index("by_space", ["spaceId"])
    .index("by_user", ["userId"])
    .index("by_expires", ["expiresAt"]),

  planVotes: defineTable({
    shareId: v.id("planShares"),
    voterId: v.string(),
    picks: v.array(v.string()),
    passes: v.array(v.string()),
    revision: v.optional(v.number()),
    updatedAt: v.number(),
    name: v.optional(v.string()),
    last: v.optional(
      v.object({
        key: v.string(),
        choice: v.union(v.literal("pick"), v.literal("pass")),
        at: v.number(),
      }),
    ),
  }).index("by_share_and_voter", ["shareId", "voterId"]),

  planVoteNotices: defineTable({
    shareId: v.id("planShares"),
    voterId: v.string(),
    createdAt: v.number(),
    deliveredAt: v.optional(v.number()),
    deliveryStatus: v.union(
      v.literal("pending"),
      v.literal("complete"),
      v.literal("failed"),
    ),
    deliveryNextAttemptAt: v.optional(v.number()),
    deliveryAttempts: v.optional(v.number()),
    deliveryRecipients: v.optional(v.array(recipientValidator)),
    deliveryError: v.optional(v.string()),
    deliverySentAt: v.optional(v.number()),
  })
    .index("by_share", ["shareId"])
    .index("by_delivery_status_and_attempt", [
      "deliveryStatus",
      "deliveryNextAttemptAt",
    ]),

  trips: defineTable({
    userId: v.string(),
    spaceId: v.id("spaces"),
    city: v.optional(v.string()),
    pace: tripPaceValidator,
    startDate: v.optional(v.string()),
    days: v.array(tripDayValidator),
    wishlist: v.array(tripStopValidator),
  })
    .index("by_user", ["userId"])
    .index("by_space", ["spaceId"]),

  tripPlans: defineTable({
    userId: v.string(),
    shareToken: v.optional(v.string()),
    listId: v.optional(v.id("sharedLists")),
    name: v.optional(v.string()),
    countries: v.optional(v.array(v.string())),
    cover: v.optional(v.string()),
    city: v.string(),
    startDate: v.optional(v.string()),
    dayCount: v.number(),
    pace: tripPaceValidator,
    interests: v.array(tripInterestValidator),
    stay: v.optional(tripStayValidator),
    dayStarts: v.optional(v.array(v.union(v.string(), v.null()))),
    stopCount: v.number(),
    savedCount: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_and_list", ["userId", "listId"])
    .index("by_share_token", ["shareToken"])
    .index("by_user_and_share_token", ["userId", "shareToken"])
    .index("by_start_date", ["startDate"])
    .index("by_user_and_start_date", ["userId", "startDate"]),

  tripOperations: defineTable({
    userId: v.string(),
    operationId: v.string(),
    tripId: v.id("tripPlans"),
    saves: v.optional(v.number()),
    suggested: v.optional(v.number()),
  }).index("by_user_and_operation_id", ["userId", "operationId"]),

  tripPlanLeases: defineTable({
    userId: v.string(),
    operationId: v.string(),
    expiresAt: v.number(),
  }).index("by_user_and_operation_id", ["userId", "operationId"]),

  savedDatePlans: defineTable({
    userId: v.string(),
    city: v.string(),
    date: v.string(),
    stops: v.array(savedDateStopValidator),
    listId: v.optional(v.id("sharedLists")),
    kind: v.optional(dateKindValidator),
    time: v.optional(savedDateTimeValidator),
    createdAt: v.optional(v.number()),
  }).index("by_user_and_date", ["userId", "date"]),

  tripStops: defineTable({
    tripId: v.id("tripPlans"),
    userId: v.string(),
    day: v.number(),
    order: v.number(),
    source: tripStopSourceValidator,
    itemId: v.optional(v.id("items")),
    name: v.string(),
    area: v.optional(v.string()),
    lat: v.number(),
    lng: v.number(),
    appleId: v.optional(v.string()),
    category: v.optional(v.string()),
    why: v.optional(v.string()),
    slot: v.optional(tripSlotValidator),
    time: v.optional(v.string()),
    note: v.optional(v.string()),
    minutes: v.optional(v.number()),
  })
    .index("by_trip_and_day", ["tripId", "day", "order"])
    .index("by_user", ["userId"]),

  sharedLists: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    cities: v.array(v.string()),
    inviteToken: v.string(),
    placeCount: v.number(),
    createdAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_invite_token", ["inviteToken"]),

  sharedListMembers: defineTable({
    listId: v.id("sharedLists"),
    userId: v.id("users"),
    joinedAt: v.number(),
    seenAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_list_and_user", ["listId", "userId"]),

  sharedListPlaces: defineTable({
    listId: v.id("sharedLists"),
    addedBy: v.id("users"),
    itemId: v.optional(v.id("items")),
    name: v.string(),
    lat: v.number(),
    lng: v.number(),
    city: v.string(),
    appleId: v.optional(v.string()),
    category: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    addedAt: v.number(),
    visitedAt: v.optional(v.number()),
    went: v.optional(
      v.array(v.object({ userId: v.id("users"), at: v.number() })),
    ),
  })
    .index("by_list_and_added", ["listId", "addedAt"])
    .index("by_added_by", ["addedBy"])
    .index("by_item_and_added_by", ["itemId", "addedBy"]),

  captureTokens: defineTable({
    shareSessionId: v.optional(v.id("authSessions")),
    userId: v.id("users"),
    tokenHash: v.string(),
    createdAt: v.number(),
    lastUsedAt: v.optional(v.number()),
  })
    .index("by_token_hash", ["tokenHash"])
    .index("by_user", ["userId"]),

  shareLinks: defineTable({
    token: v.string(),
    userId: v.string(),
    itemId: v.id("items"),
    confirmedAt: v.optional(v.number()),
    pending: v.optional(v.boolean()),
  })
    .index("by_token", ["token"])
    .index("by_item", ["itemId"])
    .index("by_user", ["userId"]),

  weeklyDigests: defineTable({
    userId: v.string(),
    weekStart: v.number(),
    itemIds: v.array(v.id("items")),
    createdAt: v.number(),
    deliveredAt: v.optional(v.number()),
    openedAt: v.optional(v.number()),
    deliveryStatus: v.optional(
      v.union(v.literal("pending"), v.literal("complete"), v.literal("failed")),
    ),
    deliveryNextAttemptAt: v.optional(v.number()),
    deliveryAttempts: v.optional(v.number()),
    deliveryRecipients: v.optional(v.array(recipientValidator)),
    deliveryError: v.optional(v.string()),
    deliverySentAt: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_user_and_week", ["userId", "weekStart"])
    .index("by_delivery_status_and_attempt", [
      "deliveryStatus",
      "deliveryNextAttemptAt",
    ]),

  saveReminders: defineTable({
    userId: v.string(),
    itemId: v.id("items"),
    kind: v.union(v.literal("read"), v.literal("cook"), v.literal("visit")),
    placeKey: v.optional(v.string()),
    createdAt: v.number(),
    deliveredAt: v.optional(v.number()),
    deliveryStatus: v.union(
      v.literal("pending"),
      v.literal("complete"),
      v.literal("failed"),
    ),
    deliveryNextAttemptAt: v.optional(v.number()),
    deliveryAttempts: v.optional(v.number()),
    deliveryRecipients: v.optional(v.array(recipientValidator)),
    deliveryError: v.optional(v.string()),
    deliverySentAt: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_user_and_item", ["userId", "itemId"])
    .index("by_user_and_place_key", ["userId", "placeKey"])
    .index("by_delivery_status_and_attempt", [
      "deliveryStatus",
      "deliveryNextAttemptAt",
    ]),

  tripEveReminders: defineTable({
    userId: v.string(),
    tripId: v.id("tripPlans"),
    startDate: v.optional(v.string()),
    createdAt: v.number(),
    deliveredAt: v.optional(v.number()),
    deliveryStatus: v.union(
      v.literal("pending"),
      v.literal("complete"),
      v.literal("failed"),
    ),
    deliveryNextAttemptAt: v.optional(v.number()),
    deliveryAttempts: v.optional(v.number()),
    deliveryRecipients: v.optional(v.array(recipientValidator)),
    deliveryError: v.optional(v.string()),
    deliverySentAt: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_trip", ["tripId"])
    .index("by_delivery_status_and_attempt", [
      "deliveryStatus",
      "deliveryNextAttemptAt",
    ]),

  freeSaves: defineTable({
    userId: v.string(),
    itemId: v.id("items"),
    status: v.union(
      v.literal("pending"),
      v.literal("placed"),
      v.literal("released"),
    ),
  })
    .index("by_user_and_status", ["userId", "status"])
    .index("by_item", ["itemId"]),

  onboardingDemos: defineTable({
    userId: v.string(),
    itemId: v.id("items"),
    createdAt: v.number(),
    retryCount: v.optional(v.number()),
  }).index("by_user", ["userId"]),

  waitlistSignups: defineTable({
    email: v.string(),
    product: v.union(v.literal("shelvr"), v.literal("shelvr-android")),
    source: v.union(
      v.literal("hero"),
      v.literal("preview"),
      v.literal("footer"),
      v.literal("plan"),
      v.literal("invite"),
      v.literal("bio"),
      v.literal("unknown"),
    ),
    consentVersion: v.string(),
    consentText: v.string(),
    consentedAt: v.number(),
    confirmedAt: v.optional(v.number()),
    confirmed: v.optional(v.boolean()),
    confirmationHash: v.optional(v.string()),
    confirmationExpiresAt: v.optional(v.number()),
    firstSubmittedAt: v.number(),
    lastSubmittedAt: v.number(),
    resendStatus: v.union(
      v.literal("pending"),
      v.literal("synced"),
      v.literal("failed"),
      v.literal("unconfigured"),
    ),
    resendContactId: v.optional(v.string()),
    resendError: v.optional(v.string()),
    resendAttempts: v.optional(v.number()),
  })
    .index("by_email_and_product", ["email", "product"])
    .index("by_confirmationHash", ["confirmationHash"])
    .index("by_confirmed_and_resendStatus_and_resendAttempts", [
      "confirmed",
      "resendStatus",
      "resendAttempts",
    ])
    .index("by_resendStatus_attempts", ["resendStatus", "resendAttempts"]),

  inviteCodes: defineTable({
    userId: v.id("users"),
    code: v.string(),
    counts: v.optional(
      v.object({
        pendingFriends: v.number(),
        earnedMonths: v.number(),
      }),
    ),
  })
    .index("by_user", ["userId"])
    .index("by_code", ["code"]),

  invites: defineTable({
    referrerId: v.id("users"),
    counted: v.optional(v.literal(true)),
    friendId: v.optional(v.id("users")),
    status: v.union(
      v.literal("pending"),
      v.literal("lapsed"),
      v.literal("capped"),
      v.literal("granting"),
      v.literal("rewarded"),
      v.literal("failed"),
    ),
    dayTwoSaveAt: v.optional(v.number()),
    grantRun: v.optional(v.number()),
    grantDueAt: v.optional(v.number()),
    claimedAt: v.optional(v.number()),
    coverUntil: v.optional(v.number()),
  })
    .index("by_status_and_grantDueAt", ["status", "grantDueAt"])
    .index("by_friend", ["friendId"])
    .index("by_referrer_and_status", ["referrerId", "status"])
    .index("by_counted_and_status_and_referrerId", [
      "counted",
      "status",
      "referrerId",
    ])
    .index("by_referrer_and_claimedAt", ["referrerId", "claimedAt"]),
});
