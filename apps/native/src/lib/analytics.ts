import {
  posthog,
  resetIfIdentified as resetClientIfIdentified,
  safeExceptionValue,
} from "@/lib/posthog";
import type { CancelSurveyReason } from "@convex/model/cancelSurveyFields";
import type { SaveSource } from "@convex/model/saveSource";
import type { SaveFailureStage } from "@convex/model/saveErrors";
import type { Goal, SavedCount } from "@/lib/onboarding-goals";
import type { OpeningLabel } from "@/lib/map-opening";
import type { SampleCityId } from "@/lib/sample-cities";
import Constants from "expo-constants";

export type AnalyticsItem = {
  _id: string;
  _creationTime: number;
  type: "image" | "link" | "note";
  fixtureKey?: string;
};

type ItemProperties = {
  item_id: string;
  item_type: AnalyticsItem["type"];
  saved_at: number;
  item_age_ms: number;
};

type ItemAction =
  | "copy"
  | "share"
  | "share_sheet_opened"
  | "open_source"
  | "open_maps"
  | "web_search"
  | "call"
  | "email"
  | "message"
  | "calendar_sheet_opened"
  | "note_edited";

export type ImageSaveFailureReason = "photo_limit" | "too_large" | "other";

export type OAuthSurface = "sign_in_view";
export type AuthMethod = "native" | "web";

export type TrialEligibility =
  | "eligible"
  | "ineligible"
  | "no_intro"
  | "unknown";

type PaywallContext = {
  offering_id?: string;
  trial_eligible?: TrialEligibility;
};

export type PaywallAttemptProperties = {
  placement: string;
  paywall_attempt_id: string;
  source_placement?: string;
} & PaywallContext;

type PaywallOutcomeProperties = PaywallAttemptProperties & {
  duration_ms: number;
};

type SaveKind = "link" | "note" | "image";

type NextUpKind = "read" | "cook" | "watch" | "open";

export type AnalyticsEventProperties = {
  onboarding_step_viewed: {
    step_id: string;
    step_index: number;
    flow_version: number;
  };
  onboarding_step_completed: {
    step_id: string;
    step_index: number;
    flow_version: number;
    duration_ms: number;
    skipped: boolean;
  };
  onboarding_opener_page_viewed: { page_index: number };
  onboarding_notifications: { action: "allow" | "skip"; granted: boolean };
  auth_started: {
    provider: string;
    method: AuthMethod;
    surface: OAuthSurface;
    auth_attempt_id: string;
  };
  auth_cancelled: {
    provider: string;
    method: AuthMethod;
    auto_retry?: true;
    elapsed_ms: number;
    browser_ms: number;
    surface: OAuthSurface;
    auth_attempt_id: string;
    // iOS reports a person backing out and a session that never presented as the same cancel.
    result: "cancel" | "dismiss";
    native_error_domain?: string;
    native_error_code?: number;
  };
  auth_failed: {
    provider: string;
    method: AuthMethod;
    auto_retry?: true;
    stage: "request" | "browser" | "exchange";
    error_code?: string;
    native_error_domain?: string;
    native_error_code?: number;
    failure_reason?: "unavailable" | "not_interactive" | "refused";
    immediate?: boolean;
    quick_failures?: number;
    error_category?: "network" | "refused" | "storage" | "server" | "other";
    elapsed_ms: number;
    surface: OAuthSurface;
    auth_attempt_id: string;
  };
  auth_succeeded: {
    provider: string;
    method: AuthMethod;
    auto_retry?: true;
    elapsed_ms: number;
    surface: OAuthSurface;
    auth_attempt_id: string;
  };
  auth_completed: Record<string, never>;
  paywall_requested: PaywallAttemptProperties;
  paywall_presentation_started: PaywallAttemptProperties;
  paywall_shown: PaywallOutcomeProperties;
  paywall_cancelled: PaywallOutcomeProperties;
  paywall_purchase_completed: PaywallOutcomeProperties & {
    product_id?: string;
  };
  paywall_restored: PaywallOutcomeProperties & { product_id?: string };
  paywall_failed: PaywallAttemptProperties & {
    reason: string;
    duration_ms: number;
  };
  entitlement_activated: {
    status: "trialing" | "pro" | "lifetime";
    source: "purchase" | "restore";
    delay_ms: number;
  };
  paywall_blocked_action_resumed: {
    placement: string;
    delay_ms: number;
    purchased_since_block: boolean;
  };
  item_opened: ItemProperties & { source: string };
  item_action: ItemProperties & { action: ItemAction };
  save_attempt_started: {
    save_source: SaveSource;
    save_kind: SaveKind;
    operation_id?: string;
    starter_city?: string;
    from?: "explore" | "map";
  };
  save_failed: {
    save_source: SaveSource;
    save_kind: SaveKind;
    stage: SaveFailureStage;
    operation_id?: string;
    starter_city?: string;
    from?: "explore" | "map";
  };
  article_saved: Record<string, never>;
  note_saved: Record<string, never>;
  images_saved: { image_count: number };
  images_save_failed: { reason: ImageSaveFailureReason; image_count: number };
  photo_captured: { capture_mode: "photo" | "sticker" };
  item_space_membership_changed: {
    membership_added: boolean;
    item_id: string;
    space_id: string;
    undone: boolean;
  };
  item_shared: { surface: "item_detail" | "feed"; share_ref?: string };
  item_link_copied: Record<string, never>;
  item_deleted: ItemProperties & { surface: "item_detail" | "feed" };
  suggestion_accepted: Record<string, never>;
  suggestion_dismissed: Record<string, never>;
  space_created: { dynamic: boolean; auto_file: boolean };
  space_updated: { dynamic: boolean; auto_file: boolean };
  space_deleted: Record<string, never>;
  space_suggestions_accepted: { suggestion_count: number };
  plan_made: { considered: number; place_count: number };
  plan_failed: { reason: "error" };
  plan_picked: { place_count: number };
  plan_place_opened: { rank: number };
  plan_place_visited: { visited: boolean };
  place_unstamped: { surface: "passport" };
  passport_opened: { places: number };
  passport_backfilled: { places: number };
  passport_stamp_landed: {
    surface: "city" | "already_been" | "next_to_stamp" | "city_stamps";
    first_in_city: boolean;
    count: number;
  };
  passport_city_completed: {
    surface: "city" | "already_been" | "next_to_stamp" | "city_stamps";
    total: number;
  };
  passport_paywall_opened: { surface: "ring" | "badge" | "city_stamp" };
  passport_city_stamps_opened: { count: number };
  passport_city_stamp_changed: { stamped: boolean; count: number };
  passport_city_stamps_claimed: { picked: number; stamped: number };
  passport_badge_unlocked: { badge: string };
  passport_badge_shared: {
    badge: string;
    surface: "moment" | "milestones";
    shared: boolean;
  };
  passport_card_share_opened: { places: number; surface: "stamp" | "passport" };
  passport_shared: { places: number; shared: boolean };
  passport_story_share_opened: { places: number; together: number };
  passport_sharing_stopped: Record<string, never>;
  passport_invite_opened: { found: boolean; signed_in: boolean };
  passport_compare_tapped: { signed_in: boolean };
  passport_compare_resumed: { found: boolean; onboarded_before: boolean };
  passport_compare_opened: {
    both: number;
    only_them: number;
    only_you: number;
  };
  passport_friend_places_saved: { saved: number; remaining: number };
  plan_shared: { place_count: number; picked: boolean };
  plan_asked: { place_count: number; reused: boolean };
  plan_ask_failed: { reason: "link" | "share" };
  plan_votes_seen: { voters: number; open: boolean };
  plan_ask_opened: { has_link: boolean };
  plan_link_reshared: { shared: boolean };
  trip_made: {
    considered: number;
    days: number;
    pace: "easy" | "balanced" | "packed";
    made: boolean;
  };
  trip_failed: { reason: "error" };
  city_opened: { count: number };
  city_place_visited: { visited: boolean };
  city_card_share_sheet_opened: { place_count: number; visited_count: number };
  map_opened: {
    count: number;
    discover: number;
    located: boolean;
    opening: OpeningLabel | "starter";
    starter_city?: string;
  };
  map_filter_selected: { kind: string };
  starter_reel_opened: { city: string; from: "explore" | "map" };
  starter_reel_saved: { city: string; from: "explore" | "map" };
  map_place_opened: { card: boolean; source: "own" | "discover" };
  map_search_result_opened: Record<string, never>;
  map_focus_shown: { exact: boolean; overview?: boolean };
  city_plan_started: {
    kind: "date" | "trip";
    from: "go_out" | "direct" | "city" | "map";
    when?: "tonight" | "day" | "days";
  };
  go_out_opened: { shared: boolean; from?: "go_out" | "city" | "map" };
  go_out_spot_opened: Record<string, never>;
  trip_blank_created: { days: number; dated: boolean; has_stay: boolean };
  trip_day_suggestions_applied: { day: number; kept: number; reviewed: number };
  map_trip_continued: { in_progress: boolean };
  trip_stop_opened: { day: number; stop: number };
  trip_directions_opened: { located: boolean };
  trip_stop_swapped: { day: number };
  trip_plan_started: {
    days: number;
    pace: "easy" | "balanced" | "packed";
    interest_count: number;
    dated: boolean;
    has_stay: boolean;
    saved_city: boolean;
  };
  trip_plan_made: {
    days: number;
    pace: "easy" | "balanced" | "packed";
    saves: number;
    suggested: number;
    made: boolean;
  };
  trip_plan_failed: { reason: "rate_limited" | "pro_required" | "error" };
  trip_plan_opened: { days: number; stops: number; saved: number };
  trip_plan_stop_opened: {
    source: "save" | "suggested" | "added" | "list";
    action: "save" | "card" | "maps";
  };
  trip_plan_deleted: Record<string, never>;
  date_plan_started: { kind: "classic" | "lowkey" | "surprise" };
  date_plan_made: {
    kind: "classic" | "lowkey";
    asked: "classic" | "lowkey" | "surprise";
    status: "ready" | "no_anchor" | "no_pair";
    evenings: number;
    suggested: number;
  };
  date_plan_failed: { reason: "rate_limited" | "pro_required" | "error" };
  date_plan_save_failed: {
    reason: "rate_limited" | "pro_required" | "error";
  };
  date_plan_swapped: { slot: "first" | "second"; swapped: boolean };
  date_plan_stop_opened: {
    source: "save" | "suggested" | "list";
    action: "save" | "card" | "maps";
  };
  date_plan_go: Record<string, never>;
  date_plan_sent: { shared: boolean };
  trip_plan_edit_started: { stops: number };
  trip_plan_stop_moved: { across_days: boolean; method: "drag" | "menu" };
  trip_plan_stop_removed: { source: "save" | "suggested" | "added" | "list" };
  trip_plan_stop_added: { from: "search" | "save"; unplanned: boolean };
  trip_plan_edit_undone: { action: "move" | "remove" };
  trip_plan_place_searched: { results: number; available: boolean };
  trip_plan_renamed: { cleared: boolean };
  trip_plan_day_start_set: { reset: boolean };
  trip_plan_stop_length_set: { minutes: number; reset: boolean };
  trip_plan_days_changed: { days: number };
  trip_plan_start_changed: Record<string, never>;
  trip_plan_stay_set: { removed: boolean; pinned: boolean };
  onboarding_completed: {
    save_pileup: string[];
    interests: string[];
    travel_vibes: string[];
    sample_city: SampleCityId | null;
    goal: Goal | null;
    goals: Goal[];
    saved_count: SavedCount | null;
    been_count: number;
    space_count: number;
    space_names: string[];
    custom_space_count: number;
    $set: { save_pileup: string[] };
  };
  feedback_invitation_shown: { surface: string; ready_count: number };
  feedback_invitation_dismissed: { surface: string };
  feedback_opened: { surface: string };
  feedback_submitted: {
    surface: string;
    char_count: number;
    delivery: "scheduled" | "unconfigured";
  };
  support_opened: Record<string, never>;
  support_message_sent: { char_count: number };
  onboarding_demo_submitted: Record<string, never>;
  onboarding_share_practice: {
    outcome:
      | "received"
      | "other_app"
      | "dismissed"
      | "sheet_stuck"
      | "skipped"
      | "sheet_failed";
  };
  shared_content_saved: { item_count: number };
  share_spots_revealed: { pin_count: number; waited_ms: number };
  share_spots_skipped: {
    reason: "missing" | "failed" | "no_place" | "timeout";
    waited_ms: number;
  };
  share_spots_city_opened: { pin_count: number };
  share_spots_map_opened: { pin_count: number; city_count: number };
  share_spots_place_removed: { pin_count: number };
  share_spots_place_restored: { pin_count: number };
  share_spots_fix_opened: { pin_count: number; staged_removals: number };
  share_spots_left: {
    pin_count: number;
    removed: number;
    via: "done" | "city" | "fix" | "back";
  };
  shared_list_created: { cities: number };
  shared_list_invite_sent: { shared: boolean; surface: "new" | "list" };
  shared_list_join_tapped: { signed_in: boolean };
  shared_list_joined: { joined: boolean; onboarded_before: boolean };
  shared_list_name_prompt: {
    kind: "join" | "create" | "joined" | "welcome";
    outcome: "named" | "skipped";
  };
  shared_list_opened: { places: number; members: number; fresh: number };
  shared_list_place_opened: { action: "save" | "card" | "maps" };
  shared_list_place_added: { from: "save" | "search" | "spots" };
  shared_list_left: { owner: boolean };
  // Android replays a share on task restore; counts the replays the share screen skipped.
  share_ghost_skipped: Record<string, never>;
  save_recall_shown: { match_count: number };
  save_recall_opened: { match_count: number };
  save_recall_dismissed: { match_count: number };
  next_up_shown: { kind: NextUpKind };
  next_up_opened: { kind: NextUpKind };
  next_up_dismissed: { kind: NextUpKind };
  save_progress_card_shown: { saved: number };
  save_progress_card_action: {
    action: "photos" | "note" | "dismiss";
    saved: number;
  };
  save_goal_reached: {
    goal: number;
    hours_since_start: number;
    card_dismissed: boolean;
  };
  review_prompted: { ready_count: number };
  trial_reminder_permission: { granted: boolean };
  trial_reminder_primer: { outcome: "accepted" | "declined" };
  welcome_save_shown: { trial: boolean };
  welcome_save_action: { action: "explore" | "dismiss"; trial: boolean };
  notification_permission_result: {
    outcome: "granted" | "provisional" | "denied";
  };
  notification_opened: { notification_kind: string; notification_id: string };
  notification_disabled: {
    notification_kind: "weekly_shelf" | "save_reminders";
  };
  cancel_survey_shown: Record<string, never>;
  cancel_survey_dismissed: Record<string, never>;
  cancel_survey_submitted: {
    reason: CancelSurveyReason;
    survey_source: "next_visit_card";
  };
};

type AnalyticsEvent = keyof AnalyticsEventProperties;

function capture<Event extends AnalyticsEvent>(
  event: Event,
  properties?: AnalyticsEventProperties[Event],
): void {
  if (!posthog) return;

  try {
    posthog.capture(event, {
      ...properties,
      environment: Constants.expoConfig?.extra?.variant ?? "development",
      analytics_version: 1,
    });
  } catch {}
}

const SAFE_ERROR_NAMES = new Set([
  "Error",
  "TypeError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "URIError",
  "EvalError",
  "AggregateError",
  "AbortError",
]);

function captureError(
  event: string,
  error: unknown,
  properties: Record<string, string | number | boolean> = {},
): void {
  const errorType =
    error instanceof Error
      ? SAFE_ERROR_NAMES.has(error.name)
        ? error.name
        : "Error"
      : "Unknown";
  console.error(event, { error_type: errorType });
  if (!posthog) return;

  try {
    const original = error instanceof Error ? error : new Error(typeof error);
    const message =
      error instanceof Error
        ? (safeExceptionValue(error.message) ??
          safeExceptionValue((error as { code?: unknown }).code) ??
          error.name)
        : original.message;
    const reported =
      message === original.message
        ? original
        : Object.assign(new Error(message), {
            name: original.name,
            stack: original.stack,
          });
    posthog.captureException(reported, {
      ...properties,
      error_event: event,
      environment: Constants.expoConfig?.extra?.variant ?? "development",
      analytics_version: 1,
    });
  } catch {}
}

function sessionId(): string | undefined {
  try {
    return posthog?.getSessionId() || undefined;
  } catch {
    return undefined;
  }
}

function itemProperties(item: AnalyticsItem): ItemProperties {
  return {
    item_id: item._id,
    item_type: item.type,
    saved_at: item._creationTime,
    item_age_ms: Math.max(0, Date.now() - item._creationTime),
  };
}

const OPENED_SOURCES = new Set(["home", "space", "search", "digest", "map"]);

function itemOpened(item: AnalyticsItem, source: string): void {
  if (!item.fixtureKey)
    capture("item_opened", {
      ...itemProperties(item),
      source: OPENED_SOURCES.has(source) ? source : "direct",
    });
}

function itemAction(item: AnalyticsItem, action: ItemAction): void {
  if (!item.fixtureKey)
    capture("item_action", { ...itemProperties(item), action });
}

function itemDeleted(
  item: AnalyticsItem,
  surface: "item_detail" | "feed",
): void {
  if (!item.fixtureKey)
    capture("item_deleted", { ...itemProperties(item), surface });
}

function identify(userId: string): void {
  if (!posthog) return;

  try {
    posthog.identify(userId);
  } catch {}
}

/** Resets only an identified PostHog user, since a reset rotates the anonymous id; call only from `useAnalyticsIdentity`. */
async function resetIfIdentified(): Promise<void> {
  if (!posthog) return;

  try {
    await resetClientIfIdentified(posthog);
  } catch {}
}

function screen(route: string): void {
  try {
    void posthog?.screen(route, {
      environment: Constants.expoConfig?.extra?.variant ?? "development",
      analytics_version: 1,
    });
  } catch {}
}

export const analytics = {
  capture,
  captureError,
  identify,
  resetIfIdentified,
  sessionId,
  screen,
  itemOpened,
  itemAction,
  itemDeleted,
};
