import Foundation

public struct LaunchTimeline: Sendable {
  public struct Destination: Sendable {
    public let landscape: CGRect
    public let wordmark: CGRect

    public init?(landscape: CGRect?, wordmark: CGRect?) {
      guard let landscape, let wordmark, !landscape.isEmpty, !wordmark.isEmpty else { return nil }
      self.landscape = landscape
      self.wordmark = wordmark
    }
  }

  public enum Phase: Sendable {
    case covering, revealing, finished

    public func maskHeight(for destination: Destination?) -> CGFloat? {
      self == .revealing ? (destination?.wordmark.maxY ?? 0) : nil
    }

    public mutating func advance(to next: Self) {
      if next == .finished || self == .covering { self = next }
    }
  }

  public enum Entrance: Int, Sendable {
    case copy, apple, google, secondary

    public static let duration = 0.34
    public var delay: Double { Double(rawValue) * 0.09 }
  }

  public static let duration = 3.5
  public static let reducedDuration = 0.4
  public static let ticketZoom = 1.012
  public static let fadeStart = 0.68
  private static let landing = duration - 0.04
  private static let moveStart = landing - 0.66
  private static let fadeIn = moveStart - 0.16
  private static let iconStart = landing - 0.4
  private static let controlsStart = landing - Entrance.duration / 2

  public let time: Double
  public let phase: Phase
  public let destination: Destination?
  public let ticketProgress: Double
  public let mapOpacity: Double
  public let settle: Double
  public let artworkFrame: CGRect
  public let artworkScale: CGFloat
  public let fade: ClosedRange<CGFloat>?
  public let wordmarkCenter: CGPoint
  public let wordmarkWidth: CGFloat
  public let wordmarkOpacity: Double
  public let iconProgress: Double

  public init(elapsed: Double, screen: CGSize, destination target: Destination?, reduced: Bool) {
    let t = reduced ? Self.duration : max(0, elapsed)
    let destination = reduced ? nil : target
    let bounds = CGRect(origin: .zero, size: screen)
    let end = destination?.landscape ?? bounds
    let move = destination == nil ? 0 : Self.smooth((t - Self.moveStart) / (Self.landing - Self.moveStart))
    let ticket = Self.smooth((t - 1.35) / 1.06)
    let fit = min(screen.width / 852, screen.height / 1846)
    func interpolate(_ a: CGFloat, _ b: CGFloat) -> CGFloat { a + (b - a) * move }

    time = t
    self.destination = destination
    if elapsed >= (reduced ? Self.reducedDuration : Self.duration) {
      phase = .finished
    } else {
      phase = destination != nil && t >= Self.controlsStart ? .revealing : .covering
    }
    ticketProgress = ticket
    mapOpacity = 1 - Self.smooth((t - 1.65) / 0.4)
    settle = move
    artworkFrame = CGRect(
      x: end.minX * move, y: end.minY * move,
      width: interpolate(bounds.width, end.width), height: interpolate(bounds.height, end.height))
    let fill = max(artworkFrame.width / 852, artworkFrame.height / 1846) / Self.ticketZoom
    artworkScale = interpolate(fit, fill)
    if destination != nil && t > Self.fadeIn {
      let band = end.height * (1 - Self.fadeStart)
      let bottom = artworkFrame.maxY
        + band * (1 - Self.smooth((t - Self.fadeIn) / (Self.moveStart - Self.fadeIn)))
      fade = (bottom - band)...bottom
    } else {
      fade = nil
    }

    let label = destination?.wordmark ?? .zero
    wordmarkCenter = CGPoint(
      x: interpolate(bounds.midX, label.midX),
      y: interpolate(bounds.midY + (502 - 23 * ticket - 923) * fit, label.midY))
    wordmarkWidth = interpolate((410 + 215 * ticket) * fit, label.width)
    wordmarkOpacity = Self.smooth((ticket - 0.58) / 0.36)
    iconProgress = destination == nil ? 0 : Self.smooth((t - Self.iconStart) / (Self.landing - Self.iconStart))
  }

  public static func smooth(_ value: Double) -> Double {
    let x = max(0, min(1, value))
    return x * x * (3 - 2 * x)
  }
}
