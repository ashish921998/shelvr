import Foundation

public struct OnboardingBurst: Sendable {
  public static let duration = 1.45
  public static let pieces = (0..<36).map(Self.init)

  public struct Frame: Sendable {
    public let x, y, angle, scale, opacity: Double
  }

  public let index: Int
  private let delay, lifetime, spread, lift, spin, phase: Double

  private init(_ index: Int) {
    self.index = index
    let direction = Double(index) * 2.399963
    let reach = 48 + Double(index * 31 % 60)
    delay = Double(index * 7 % 19) / 100
    lifetime = 0.85 + Double(index * 17 % 42) / 100
    spread = sin(direction) * reach
    lift = 40 + cos(direction) * reach * 0.72
    phase = direction.truncatingRemainder(dividingBy: .pi * 2)
    spin = (index.isMultiple(of: 2) ? 1 : -1) * (2.4 + Double(index % 5))
  }

  public func frame(at elapsed: Double, besideTitle: Bool) -> Frame? {
    let t = (elapsed - delay) / lifetime
    guard t > 0, t < 1 else { return nil }
    let travel = 1 - exp(-4.5 * t)
    let x = spread * travel + 6 * sin(phase + 8 * t) * t
    let y = -lift * travel * (besideTitle ? 0.61 : 0.85) + (besideTitle ? 56 : 76) * t * t
    let fade = min(1, t * 14, (1 - t) * 2.5)
    let clearance = besideTitle ? max(0, min(1, max(x + 18, -y - 30) / 12, (26 - y) / 14)) : 1
    return Frame(x: x, y: y, angle: phase + spin * t, scale: 0.25 + 0.75 * fade, opacity: fade * clearance)
  }
}
