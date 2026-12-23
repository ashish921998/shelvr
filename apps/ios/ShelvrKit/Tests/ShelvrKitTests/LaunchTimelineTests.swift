import Foundation
import Testing

@testable import ShelvrKit

struct LaunchTimelineTests {
  private let phone = CGSize(width: 402, height: 874)
  private let landscape = CGRect(x: 0, y: 0, width: 402, height: 432)
  private let wordmark = CGRect(x: 170, y: 456, width: 105, height: 46)

  private func frame(_ elapsed: Double, reduced: Bool = false) -> LaunchTimeline {
    LaunchTimeline(elapsed: elapsed, screen: phone,
      destination: .init(landscape: landscape, wordmark: wordmark), reduced: reduced)
  }

  @Test func originalPhoneTimingAndMidpoint() {
    let start = frame(2.8)
    #expect(start.ticketProgress == 1)
    #expect(start.settle == 0)
    #expect(start.wordmarkOpacity == 1)
    #expect(start.iconProgress == 0)
    let scale = min(phone.width / 852, phone.height / 1846)
    #expect(abs(start.wordmarkWidth - 625 * scale) < 0.001)
    #expect(abs(start.wordmarkCenter.y - (437 - 444 * scale)) < 0.001)
    let halfway = frame(3.13)
    #expect(abs(halfway.settle - 0.5) < 0.0001)
    #expect(abs(halfway.wordmarkCenter.x - (201 + wordmark.midX) / 2) < 0.001)
    #expect(abs(halfway.artworkFrame.midY - (437 + landscape.midY) / 2) < 0.001)
    #expect(halfway.iconProgress > 0 && halfway.iconProgress < 1)
    #expect(frame(3.28).phase == .covering)
    #expect(frame(3.29).phase == .revealing)
    #expect(frame(3.46).iconProgress == 1)
    #expect(frame(3.49).phase == .revealing)
    #expect(frame(3.5).phase == .finished)
  }

  @Test(arguments: [
    CGRect(x: 0, y: 0, width: 402, height: 432),
    CGRect(x: 0, y: 164, width: 1024, height: 560),
    CGRect(x: 36, y: 48, width: 1294, height: 560),
    CGRect(x: 14, y: 65, width: 240, height: 560)
  ])
  func landingUsesTheFullMeasuredFrame(_ image: CGRect) throws {
    let screen = CGSize(width: image.maxX + image.minX, height: image.maxY + 450)
    let label = CGRect(x: image.midX - 31, y: image.maxY + 24, width: 105, height: 46)
    let landed = LaunchTimeline(elapsed: 3.48, screen: screen,
      destination: .init(landscape: image, wordmark: label), reduced: false)
    #expect(landed.artworkFrame == image)
    #expect(landed.wordmarkCenter == CGPoint(x: label.midX, y: label.midY))
    #expect(landed.wordmarkWidth == label.width)
    #expect(landed.wordmarkOpacity == 1)
    let fill = max(image.width / 852, image.height / 1846)
    #expect(abs(landed.artworkScale * LaunchTimeline.ticketZoom - fill) < 0.0001)
    let fade = try #require(landed.fade)
    #expect(abs(fade.lowerBound - (image.minY + image.height * 0.68)) < 0.001)
    #expect(fade.upperBound == image.maxY)
  }

  @Test func missingOrEmptyMeasurementsKeepTheSplashCentered() {
    #expect(LaunchTimeline.Destination(landscape: landscape, wordmark: nil) == nil)
    #expect(LaunchTimeline.Destination(landscape: nil, wordmark: wordmark) == nil)
    #expect(LaunchTimeline.Destination(landscape: .zero, wordmark: wordmark) == nil)
    #expect(LaunchTimeline.Destination(landscape: landscape, wordmark: .zero) == nil)
    let splash = LaunchTimeline(elapsed: 3.4, screen: phone, destination: nil, reduced: false)
    #expect(splash.artworkFrame == CGRect(origin: .zero, size: phone))
    #expect(splash.settle == 0 && splash.fade == nil && splash.phase == .covering)
    #expect(LaunchTimeline(elapsed: 3.5, screen: phone, destination: nil, reduced: false).phase == .finished)
  }

  @Test func losingAnchorsDuringRevealDoesNotCoverTheControlsAgain() throws {
    var phase = LaunchTimeline.Phase.covering
    #expect(phase.maskHeight(for: nil) == nil)
    let reveal = frame(3.3)
    let target = try #require(reveal.destination)
    phase.advance(to: reveal.phase)
    #expect(phase.maskHeight(for: target) == wordmark.maxY)

    let interrupted = LaunchTimeline(elapsed: 3.4, screen: phone, destination: nil, reduced: false)
    phase.advance(to: interrupted.phase)
    #expect(phase == .revealing)
    #expect(phase.maskHeight(for: interrupted.destination) == 0)
  }

  @Test func reducedMotionUsesAStaticTicketAndShortDismissal() {
    let first = frame(0, reduced: true)
    #expect(first.ticketProgress == 1 && first.wordmarkOpacity == 1)
    #expect(first.destination == nil && first.settle == 0 && first.iconProgress == 0)
    #expect(first.artworkFrame == frame(0.39, reduced: true).artworkFrame)
    #expect(frame(0.39, reduced: true).phase == .covering)
    #expect(frame(0.4, reduced: true).phase == .finished)
  }

  @Test func skippingAndLateFramesCannotRestartLaunch() {
    var phase = LaunchTimeline.Phase.covering
    phase.advance(to: .revealing)
    phase.advance(to: .covering)
    #expect(phase == .revealing)
    phase.advance(to: .finished)
    phase.advance(to: .revealing)
    #expect(phase == .finished)
    var skipped = LaunchTimeline.Phase.covering
    skipped.advance(to: .finished)
    skipped.advance(to: frame(2).phase)
    #expect(skipped == .finished)
  }

  @Test func copyPrecedesTheProvidersAndSecondaryActions() {
    let steps: [LaunchTimeline.Entrance] = [.copy, .apple, .google, .secondary]
    #expect(steps.map { Int(($0.delay * 1000).rounded()) } == [0, 90, 180, 270])
    #expect(LaunchTimeline.Entrance.duration == 0.34)
  }
}
