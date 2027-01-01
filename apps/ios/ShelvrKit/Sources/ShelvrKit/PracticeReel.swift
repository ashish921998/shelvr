import Foundation

public enum ReelFailure: String, CaseIterable, Sendable {
  case videoURLMissing = "video_url_missing"
  case navigationFailed = "navigation_failed"
  case mediaError = "media_error"
  case autoplayRejected = "autoplay_rejected"
  case unknown

  public static func navigation(_ error: any Error) -> Self? {
    let error = error as NSError
    let cancelled = error.domain == NSURLErrorDomain && error.code == NSURLErrorCancelled
    let interrupted = error.domain == "WebKitErrorDomain" && error.code == 102
    return cancelled || interrupted ? nil : .navigationFailed
  }
}

public enum ReelSignal: Equatable, Sendable {
  case playing
  case failed(ReelFailure)

  public init?(message: String?) {
    if message == "playing" {
      self = .playing
    } else if let failure = message.flatMap(ReelFailure.init) {
      self = .failed(failure)
    } else { return nil }
  }

  public var failure: ReelFailure? {
    if case .failed(let failure) = self { failure } else { nil }
  }
}

public struct PracticeReel: Sendable {
  public enum Stage: String, CaseIterable, Sendable {
    case reel
    case shareSheet = "share_sheet"
    case destinationSelection = "destination_selection"
    case completed
  }

  private enum Playback: String { case loading, playing, failed }

  private var playback = Playback.loading
  private var playbackStarted = false
  private var furthestStage = Stage.reel
  private var attempts = 0

  public init() {}

  public mutating func receive(_ signal: ReelSignal, elapsed: Int) -> [String: Any]? {
    playback = signal == .playing ? .playing : .failed
    guard signal == .playing, !playbackStarted else { return nil }
    playbackStarted = true
    return ["time_to_play_ms": elapsed, "flow_version": OnboardingProgress.flowVersion]
  }

  public mutating func tapShare(elapsed: Int) -> [String: Any] {
    attempts += 1
    reach(.shareSheet)
    return ["elapsed_ms": elapsed, "playback_state": playback.rawValue, "attempt_count": attempts,
      "flow_version": OnboardingProgress.flowVersion]
  }

  public mutating func reach(_ stage: Stage) {
    furthestStage = Stage.allCases.last { $0 == stage || $0 == furthestStage } ?? stage
  }

  public var completionProperties: [String: Any] {
    ["playback_state": playback.rawValue, "furthest_stage": furthestStage.rawValue, "attempt_count": attempts]
  }
}
