/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as accountTelemetry from "../accountTelemetry.js";
import type * as ai from "../ai.js";
import type * as aiConsent from "../aiConsent.js";
import type * as aiRecommendForSpace from "../aiRecommendForSpace.js";
import type * as analytics from "../analytics.js";
import type * as appIntents from "../appIntents.js";
import type * as appleProfile from "../appleProfile.js";
import type * as appleRevoke from "../appleRevoke.js";
import type * as auth from "../auth.js";
import type * as cancelSurvey from "../cancelSurvey.js";
import type * as cityIdentity from "../cityIdentity.js";
import type * as cityPhotoLookup from "../cityPhotoLookup.js";
import type * as cityPhotos from "../cityPhotos.js";
import type * as cityStamps from "../cityStamps.js";
import type * as creatorAccess from "../creatorAccess.js";
import type * as crons from "../crons.js";
import type * as datePlanData from "../datePlanData.js";
import type * as datePlans from "../datePlans.js";
import type * as devFixtures from "../devFixtures.js";
import type * as emailKeys from "../emailKeys.js";
import type * as feedback from "../feedback.js";
import type * as freeSaves from "../freeSaves.js";
import type * as googleKeys from "../googleKeys.js";
import type * as health from "../health.js";
import type * as http from "../http.js";
import type * as invites from "../invites.js";
import type * as items from "../items.js";
import type * as legalConsent from "../legalConsent.js";
import type * as legalConsentSync from "../legalConsentSync.js";
import type * as mapPlaces from "../mapPlaces.js";
import type * as model_accountCreated from "../model/accountCreated.js";
import type * as model_aiConsent from "../model/aiConsent.js";
import type * as model_aiProvider from "../model/aiProvider.js";
import type * as model_appleClient from "../model/appleClient.js";
import type * as model_appleIdToken from "../model/appleIdToken.js";
import type * as model_appleJws from "../model/appleJws.js";
import type * as model_appleMaps from "../model/appleMaps.js";
import type * as model_appleSigning from "../model/appleSigning.js";
import type * as model_appleTokens from "../model/appleTokens.js";
import type * as model_auth from "../model/auth.js";
import type * as model_badges from "../model/badges.js";
import type * as model_cancelSurveyFields from "../model/cancelSurveyFields.js";
import type * as model_captureRequest from "../model/captureRequest.js";
import type * as model_captureTokens from "../model/captureTokens.js";
import type * as model_catalogRelease from "../model/catalogRelease.js";
import type * as model_cityCompletion from "../model/cityCompletion.js";
import type * as model_cityPhoto from "../model/cityPhoto.js";
import type * as model_cityResolution from "../model/cityResolution.js";
import type * as model_citySeed from "../model/citySeed.js";
import type * as model_cityStamps from "../model/cityStamps.js";
import type * as model_clientIp from "../model/clientIp.js";
import type * as model_countScan from "../model/countScan.js";
import type * as model_datePlan from "../model/datePlan.js";
import type * as model_dateRank from "../model/dateRank.js";
import type * as model_demoErrors from "../model/demoErrors.js";
import type * as model_deployment from "../model/deployment.js";
import type * as model_directPush from "../model/directPush.js";
import type * as model_e2eFreePlan from "../model/e2eFreePlan.js";
import type * as model_emailKey from "../model/emailKey.js";
import type * as model_entitlement from "../model/entitlement.js";
import type * as model_externalUrl from "../model/externalUrl.js";
import type * as model_fakeAi from "../model/fakeAi.js";
import type * as model_feedbackFields from "../model/feedbackFields.js";
import type * as model_fieldProvenance from "../model/fieldProvenance.js";
import type * as model_fieldProvenanceWrite from "../model/fieldProvenanceWrite.js";
import type * as model_firstName from "../model/firstName.js";
import type * as model_googleIdToken from "../model/googleIdToken.js";
import type * as model_imagePolicy from "../model/imagePolicy.js";
import type * as model_imageSize from "../model/imageSize.js";
import type * as model_importPreview from "../model/importPreview.js";
import type * as model_invite from "../model/invite.js";
import type * as model_itemFields from "../model/itemFields.js";
import type * as model_legalConsent from "../model/legalConsent.js";
import type * as model_localization from "../model/localization.js";
import type * as model_log from "../model/log.js";
import type * as model_memberships from "../model/memberships.js";
import type * as model_notificationFields from "../model/notificationFields.js";
import type * as model_notificationSchedule from "../model/notificationSchedule.js";
import type * as model_openPlaces from "../model/openPlaces.js";
import type * as model_openRelease from "../model/openRelease.js";
import type * as model_oracle from "../model/oracle.js";
import type * as model_pageRead from "../model/pageRead.js";
import type * as model_pageReadCore from "../model/pageReadCore.js";
import type * as model_passport from "../model/passport.js";
import type * as model_passportMap from "../model/passportMap.js";
import type * as model_paymentTelemetry from "../model/paymentTelemetry.js";
import type * as model_placeIdentity from "../model/placeIdentity.js";
import type * as model_placeImport from "../model/placeImport.js";
import type * as model_placeIndex from "../model/placeIndex.js";
import type * as model_placeKinds from "../model/placeKinds.js";
import type * as model_placeList from "../model/placeList.js";
import type * as model_placeName from "../model/placeName.js";
import type * as model_placeRefAudit from "../model/placeRefAudit.js";
import type * as model_placeRefBackfill from "../model/placeRefBackfill.js";
import type * as model_placeRefFields from "../model/placeRefFields.js";
import type * as model_placeReleaseBackfill from "../model/placeReleaseBackfill.js";
import type * as model_placeRemovals from "../model/placeRemovals.js";
import type * as model_placeVisits from "../model/placeVisits.js";
import type * as model_placeVocab from "../model/placeVocab.js";
import type * as model_plan from "../model/plan.js";
import type * as model_planVote from "../model/planVote.js";
import type * as model_posthogCapture from "../model/posthogCapture.js";
import type * as model_previewCounts from "../model/previewCounts.js";
import type * as model_providerRefs from "../model/providerRefs.js";
import type * as model_publicFunctions from "../model/publicFunctions.js";
import type * as model_pushDevices from "../model/pushDevices.js";
import type * as model_rateLimiter from "../model/rateLimiter.js";
import type * as model_readBudget from "../model/readBudget.js";
import type * as model_readers_googleMaps from "../model/readers/googleMaps.js";
import type * as model_readers_instagram from "../model/readers/instagram.js";
import type * as model_readers_pinterest from "../model/readers/pinterest.js";
import type * as model_readers_tiktok from "../model/readers/tiktok.js";
import type * as model_readers_x from "../model/readers/x.js";
import type * as model_readers_youtube from "../model/readers/youtube.js";
import type * as model_recipeMarkup from "../model/recipeMarkup.js";
import type * as model_recommend from "../model/recommend.js";
import type * as model_reelPlaces from "../model/reelPlaces.js";
import type * as model_resend from "../model/resend.js";
import type * as model_retentionMessaging from "../model/retentionMessaging.js";
import type * as model_revenuecat from "../model/revenuecat.js";
import type * as model_revenuecatApi from "../model/revenuecatApi.js";
import type * as model_revenuecatReconcile from "../model/revenuecatReconcile.js";
import type * as model_safeFetch from "../model/safeFetch.js";
import type * as model_saveErrors from "../model/saveErrors.js";
import type * as model_savePlaces from "../model/savePlaces.js";
import type * as model_saveReminders from "../model/saveReminders.js";
import type * as model_saveSource from "../model/saveSource.js";
import type * as model_saveVenues from "../model/saveVenues.js";
import type * as model_searchText from "../model/searchText.js";
import type * as model_secureCompare from "../model/secureCompare.js";
import type * as model_settlement from "../model/settlement.js";
import type * as model_sharedListLimits from "../model/sharedListLimits.js";
import type * as model_sharedLists from "../model/sharedLists.js";
import type * as model_spaceName from "../model/spaceName.js";
import type * as model_spaceOrder from "../model/spaceOrder.js";
import type * as model_storage from "../model/storage.js";
import type * as model_storedImage from "../model/storedImage.js";
import type * as model_supportGuide from "../model/supportGuide.js";
import type * as model_trip from "../model/trip.js";
import type * as model_tripCountries from "../model/tripCountries.js";
import type * as model_tripEve from "../model/tripEve.js";
import type * as model_tripPlace from "../model/tripPlace.js";
import type * as model_tripPlan from "../model/tripPlan.js";
import type * as model_tripSharePage from "../model/tripSharePage.js";
import type * as model_tripSuggest from "../model/tripSuggest.js";
import type * as model_venueLabel from "../model/venueLabel.js";
import type * as model_venuePreviewCounters from "../model/venuePreviewCounters.js";
import type * as model_venuePreviewReads from "../model/venuePreviewReads.js";
import type * as model_venuePreviewTally from "../model/venuePreviewTally.js";
import type * as model_videoTranscript from "../model/videoTranscript.js";
import type * as model_weeklyShelf from "../model/weeklyShelf.js";
import type * as notificationDelivery from "../notificationDelivery.js";
import type * as notifications from "../notifications.js";
import type * as oracle from "../oracle.js";
import type * as oracleLimits from "../oracleLimits.js";
import type * as passportShares from "../passportShares.js";
import type * as paymentTelemetry from "../paymentTelemetry.js";
import type * as placeCorrectionSearch from "../placeCorrectionSearch.js";
import type * as placeCorrections from "../placeCorrections.js";
import type * as placeImportPreview from "../placeImportPreview.js";
import type * as placePins from "../placePins.js";
import type * as placeProvenance from "../placeProvenance.js";
import type * as placeRefs from "../placeRefs.js";
import type * as placeVisits from "../placeVisits.js";
import type * as places from "../places.js";
import type * as placesImport from "../placesImport.js";
import type * as planShares from "../planShares.js";
import type * as reelPlaces from "../reelPlaces.js";
import type * as savePlaces from "../savePlaces.js";
import type * as saveVenuePreview from "../saveVenuePreview.js";
import type * as savedDatePlans from "../savedDatePlans.js";
import type * as sharedLists from "../sharedLists.js";
import type * as spaces from "../spaces.js";
import type * as subscriptions from "../subscriptions.js";
import type * as support from "../support.js";
import type * as tripData from "../tripData.js";
import type * as tripPlanner from "../tripPlanner.js";
import type * as tripPlannerData from "../tripPlannerData.js";
import type * as tripShares from "../tripShares.js";
import type * as users from "../users.js";
import type * as waitlist from "../waitlist.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  accountTelemetry: typeof accountTelemetry;
  ai: typeof ai;
  aiConsent: typeof aiConsent;
  aiRecommendForSpace: typeof aiRecommendForSpace;
  analytics: typeof analytics;
  appIntents: typeof appIntents;
  appleProfile: typeof appleProfile;
  appleRevoke: typeof appleRevoke;
  auth: typeof auth;
  cancelSurvey: typeof cancelSurvey;
  cityIdentity: typeof cityIdentity;
  cityPhotoLookup: typeof cityPhotoLookup;
  cityPhotos: typeof cityPhotos;
  cityStamps: typeof cityStamps;
  creatorAccess: typeof creatorAccess;
  crons: typeof crons;
  datePlanData: typeof datePlanData;
  datePlans: typeof datePlans;
  devFixtures: typeof devFixtures;
  emailKeys: typeof emailKeys;
  feedback: typeof feedback;
  freeSaves: typeof freeSaves;
  googleKeys: typeof googleKeys;
  health: typeof health;
  http: typeof http;
  invites: typeof invites;
  items: typeof items;
  legalConsent: typeof legalConsent;
  legalConsentSync: typeof legalConsentSync;
  mapPlaces: typeof mapPlaces;
  "model/accountCreated": typeof model_accountCreated;
  "model/aiConsent": typeof model_aiConsent;
  "model/aiProvider": typeof model_aiProvider;
  "model/appleClient": typeof model_appleClient;
  "model/appleIdToken": typeof model_appleIdToken;
  "model/appleJws": typeof model_appleJws;
  "model/appleMaps": typeof model_appleMaps;
  "model/appleSigning": typeof model_appleSigning;
  "model/appleTokens": typeof model_appleTokens;
  "model/auth": typeof model_auth;
  "model/badges": typeof model_badges;
  "model/cancelSurveyFields": typeof model_cancelSurveyFields;
  "model/captureRequest": typeof model_captureRequest;
  "model/captureTokens": typeof model_captureTokens;
  "model/catalogRelease": typeof model_catalogRelease;
  "model/cityCompletion": typeof model_cityCompletion;
  "model/cityPhoto": typeof model_cityPhoto;
  "model/cityResolution": typeof model_cityResolution;
  "model/citySeed": typeof model_citySeed;
  "model/cityStamps": typeof model_cityStamps;
  "model/clientIp": typeof model_clientIp;
  "model/countScan": typeof model_countScan;
  "model/datePlan": typeof model_datePlan;
  "model/dateRank": typeof model_dateRank;
  "model/demoErrors": typeof model_demoErrors;
  "model/deployment": typeof model_deployment;
  "model/directPush": typeof model_directPush;
  "model/e2eFreePlan": typeof model_e2eFreePlan;
  "model/emailKey": typeof model_emailKey;
  "model/entitlement": typeof model_entitlement;
  "model/externalUrl": typeof model_externalUrl;
  "model/fakeAi": typeof model_fakeAi;
  "model/feedbackFields": typeof model_feedbackFields;
  "model/fieldProvenance": typeof model_fieldProvenance;
  "model/fieldProvenanceWrite": typeof model_fieldProvenanceWrite;
  "model/firstName": typeof model_firstName;
  "model/googleIdToken": typeof model_googleIdToken;
  "model/imagePolicy": typeof model_imagePolicy;
  "model/imageSize": typeof model_imageSize;
  "model/importPreview": typeof model_importPreview;
  "model/invite": typeof model_invite;
  "model/itemFields": typeof model_itemFields;
  "model/legalConsent": typeof model_legalConsent;
  "model/localization": typeof model_localization;
  "model/log": typeof model_log;
  "model/memberships": typeof model_memberships;
  "model/notificationFields": typeof model_notificationFields;
  "model/notificationSchedule": typeof model_notificationSchedule;
  "model/openPlaces": typeof model_openPlaces;
  "model/openRelease": typeof model_openRelease;
  "model/oracle": typeof model_oracle;
  "model/pageRead": typeof model_pageRead;
  "model/pageReadCore": typeof model_pageReadCore;
  "model/passport": typeof model_passport;
  "model/passportMap": typeof model_passportMap;
  "model/paymentTelemetry": typeof model_paymentTelemetry;
  "model/placeIdentity": typeof model_placeIdentity;
  "model/placeImport": typeof model_placeImport;
  "model/placeIndex": typeof model_placeIndex;
  "model/placeKinds": typeof model_placeKinds;
  "model/placeList": typeof model_placeList;
  "model/placeName": typeof model_placeName;
  "model/placeRefAudit": typeof model_placeRefAudit;
  "model/placeRefBackfill": typeof model_placeRefBackfill;
  "model/placeRefFields": typeof model_placeRefFields;
  "model/placeReleaseBackfill": typeof model_placeReleaseBackfill;
  "model/placeRemovals": typeof model_placeRemovals;
  "model/placeVisits": typeof model_placeVisits;
  "model/placeVocab": typeof model_placeVocab;
  "model/plan": typeof model_plan;
  "model/planVote": typeof model_planVote;
  "model/posthogCapture": typeof model_posthogCapture;
  "model/previewCounts": typeof model_previewCounts;
  "model/providerRefs": typeof model_providerRefs;
  "model/publicFunctions": typeof model_publicFunctions;
  "model/pushDevices": typeof model_pushDevices;
  "model/rateLimiter": typeof model_rateLimiter;
  "model/readBudget": typeof model_readBudget;
  "model/readers/googleMaps": typeof model_readers_googleMaps;
  "model/readers/instagram": typeof model_readers_instagram;
  "model/readers/pinterest": typeof model_readers_pinterest;
  "model/readers/tiktok": typeof model_readers_tiktok;
  "model/readers/x": typeof model_readers_x;
  "model/readers/youtube": typeof model_readers_youtube;
  "model/recipeMarkup": typeof model_recipeMarkup;
  "model/recommend": typeof model_recommend;
  "model/reelPlaces": typeof model_reelPlaces;
  "model/resend": typeof model_resend;
  "model/retentionMessaging": typeof model_retentionMessaging;
  "model/revenuecat": typeof model_revenuecat;
  "model/revenuecatApi": typeof model_revenuecatApi;
  "model/revenuecatReconcile": typeof model_revenuecatReconcile;
  "model/safeFetch": typeof model_safeFetch;
  "model/saveErrors": typeof model_saveErrors;
  "model/savePlaces": typeof model_savePlaces;
  "model/saveReminders": typeof model_saveReminders;
  "model/saveSource": typeof model_saveSource;
  "model/saveVenues": typeof model_saveVenues;
  "model/searchText": typeof model_searchText;
  "model/secureCompare": typeof model_secureCompare;
  "model/settlement": typeof model_settlement;
  "model/sharedListLimits": typeof model_sharedListLimits;
  "model/sharedLists": typeof model_sharedLists;
  "model/spaceName": typeof model_spaceName;
  "model/spaceOrder": typeof model_spaceOrder;
  "model/storage": typeof model_storage;
  "model/storedImage": typeof model_storedImage;
  "model/supportGuide": typeof model_supportGuide;
  "model/trip": typeof model_trip;
  "model/tripCountries": typeof model_tripCountries;
  "model/tripEve": typeof model_tripEve;
  "model/tripPlace": typeof model_tripPlace;
  "model/tripPlan": typeof model_tripPlan;
  "model/tripSharePage": typeof model_tripSharePage;
  "model/tripSuggest": typeof model_tripSuggest;
  "model/venueLabel": typeof model_venueLabel;
  "model/venuePreviewCounters": typeof model_venuePreviewCounters;
  "model/venuePreviewReads": typeof model_venuePreviewReads;
  "model/venuePreviewTally": typeof model_venuePreviewTally;
  "model/videoTranscript": typeof model_videoTranscript;
  "model/weeklyShelf": typeof model_weeklyShelf;
  notificationDelivery: typeof notificationDelivery;
  notifications: typeof notifications;
  oracle: typeof oracle;
  oracleLimits: typeof oracleLimits;
  passportShares: typeof passportShares;
  paymentTelemetry: typeof paymentTelemetry;
  placeCorrectionSearch: typeof placeCorrectionSearch;
  placeCorrections: typeof placeCorrections;
  placeImportPreview: typeof placeImportPreview;
  placePins: typeof placePins;
  placeProvenance: typeof placeProvenance;
  placeRefs: typeof placeRefs;
  placeVisits: typeof placeVisits;
  places: typeof places;
  placesImport: typeof placesImport;
  planShares: typeof planShares;
  reelPlaces: typeof reelPlaces;
  savePlaces: typeof savePlaces;
  saveVenuePreview: typeof saveVenuePreview;
  savedDatePlans: typeof savedDatePlans;
  sharedLists: typeof sharedLists;
  spaces: typeof spaces;
  subscriptions: typeof subscriptions;
  support: typeof support;
  tripData: typeof tripData;
  tripPlanner: typeof tripPlanner;
  tripPlannerData: typeof tripPlannerData;
  tripShares: typeof tripShares;
  users: typeof users;
  waitlist: typeof waitlist;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
  geospatial: import("@convex-dev/geospatial/_generated/component.js").ComponentApi<"geospatial">;
};
