import Foundation
import Testing
@testable import ShelvrKit

private func play(_ message: String, in practice: inout PracticeReel, at elapsed: Int = 0) throws -> [String: Any]? {
  practice.receive(try #require(ReelSignal(message: message)), elapsed: elapsed)
}

private func expectCompletion(_ practice: PracticeReel, playback: String, stage: String, attempts: Int) {
  let sent = practice.completionProperties
  #expect(Set(sent.keys) == ["playback_state", "furthest_stage", "attempt_count"])
  #expect(sent["playback_state"] as? String == playback)
  #expect(sent["furthest_stage"] as? String == stage)
  #expect(sent["attempt_count"] as? Int == attempts)
}

@Test func skippingBeforePlaybackReportsALoadingReel() {
  expectCompletion(PracticeReel(), playback: "loading", stage: "reel", attempts: 0)
}

@Test func skippingAPlayingReelReportsNoInteraction() throws {
  var practice = PracticeReel()
  let started = try #require(try play("playing", in: &practice, at: 1840))
  #expect(Set(started.keys) == ["time_to_play_ms", "flow_version"])
  #expect(started["time_to_play_ms"] as? Int == 1840)
  #expect(started["flow_version"] as? Int == OnboardingProgress.flowVersion)
  expectCompletion(practice, playback: "playing", stage: "reel", attempts: 0)
}

@Test(arguments: ["video_url_missing", "navigation_failed", "media_error", "autoplay_rejected", "unknown"])
func skippingAFailedReelReportsTheFailure(reason: String) throws {
  var practice = PracticeReel()
  #expect(ReelSignal(message: reason)?.failure?.rawValue == reason)
  #expect(try play(reason, in: &practice) == nil)
  expectCompletion(practice, playback: "failed", stage: "reel", attempts: 0)
}

@Test func dismissingTheShareSheetKeepsItAsTheFurthestStage() throws {
  var practice = PracticeReel()
  _ = try play("playing", in: &practice)
  let tapped = practice.tapShare(elapsed: 5200)
  #expect(Set(tapped.keys) == ["elapsed_ms", "playback_state", "attempt_count", "flow_version"])
  #expect(tapped["elapsed_ms"] as? Int == 5200)
  #expect(tapped["playback_state"] as? String == "playing")
  #expect(tapped["attempt_count"] as? Int == 1)
  #expect(tapped["flow_version"] as? Int == OnboardingProgress.flowVersion)
  expectCompletion(practice, playback: "playing", stage: "share_sheet", attempts: 1)
}

@Test func reopeningTheSheetKeepsDestinationSelectionAsTheFurthestStage() {
  var practice = PracticeReel()
  _ = practice.tapShare(elapsed: 100)
  practice.reach(.destinationSelection)
  expectCompletion(practice, playback: "loading", stage: "destination_selection", attempts: 1)
  #expect(practice.tapShare(elapsed: 900)["attempt_count"] as? Int == 2)
  expectCompletion(practice, playback: "loading", stage: "destination_selection", attempts: 2)
}

@Test func retryingAndFinishingReportsACompletedPractice() throws {
  var practice = PracticeReel()
  _ = try play("playing", in: &practice)
  _ = practice.tapShare(elapsed: 100)
  _ = practice.tapShare(elapsed: 900)
  practice.reach(.destinationSelection)
  practice.reach(.completed)
  expectCompletion(practice, playback: "playing", stage: "completed", attempts: 2)
}

@Test func repeatedPlaybackCallbacksStartOncePerPresentation() throws {
  var practice = PracticeReel()
  #expect(try play("playing", in: &practice) != nil)
  #expect(try play("playing", in: &practice) == nil)
  #expect(try play("media_error", in: &practice) == nil)
  #expect(try play("playing", in: &practice) == nil)
  practice = PracticeReel()
  #expect(try play("playing", in: &practice) != nil)
}

@Test func pageMessagesOutsideTheKnownSetAreIgnored() {
  for message in [nil, "", "failed", "https://example.com/reel", "NotAllowedError: denied"] {
    #expect(ReelSignal(message: message) == nil)
  }
}

@Test func cancelledNavigationIsNotAFailure() {
  #expect(ReelFailure.navigation(URLError(.cancelled)) == nil)
  #expect(ReelFailure.navigation(NSError(domain: "WebKitErrorDomain", code: 102)) == nil)
  #expect(ReelFailure.navigation(URLError(.notConnectedToInternet)) == .navigationFailed)
  #expect(ReelFailure.navigation(URLError(.timedOut)) == .navigationFailed)
}

@Test func onlyOnboardingListensToTheReelAndSendsPracticeEvents() throws {
  let app = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../../Shelvr").standardized
  let files = try #require(FileManager.default.enumerator(at: app, includingPropertiesForKeys: nil))
    .compactMap { $0 as? URL }.filter { $0.pathExtension == "swift" }
  let sources = try files.map { (name: $0.lastPathComponent, text: try String(contentsOf: $0, encoding: .utf8)) }
  func users(of text: String) -> [String] { sources.filter { $0.text.contains(text) }.map(\.name).sorted() }

  #expect(users(of: "ReelPlayer(url:") == ["OnboardingSamples.swift", "StarterReels.swift"])
  #expect(users(of: "onSignal:") == ["OnboardingSamples.swift", "OnboardingView.swift"])
  #expect(users(of: "OnboardingReelCard(poster:") == ["OnboardingView.swift"])
  for event in ["onboarding_reel_playback_started", "onboarding_practice_share_tapped"] {
    #expect(users(of: event) == ["OnboardingView.swift"])
  }
}
