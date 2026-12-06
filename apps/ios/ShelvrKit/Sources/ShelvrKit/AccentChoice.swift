import Foundation

public enum AccentChoice: String, CaseIterable, Codable, Sendable {
  case classic, coral, pink, blue, green, purple

  public struct Tones: Equatable, Sendable {
    public let fill, soft, text: UInt32
  }

  public static let storageKey = "swift.accent"
  public static let lookFlag = "onboarding-look-step"

  public init(stored: String?) {
    self = stored.flatMap(Self.init(rawValue:)) ?? .classic
  }

  public static func showsLookStep(flag: Any?) -> Bool {
    (flag as? String) == "test"
  }

  public func tones(dark: Bool) -> Tones {
    switch (self, dark) {
    case (.classic, false): Tones(fill: 0xe6a23c, soft: 0xf7e8cd, text: 0x935d09)
    case (.classic, true): Tones(fill: 0xe6a23c, soft: 0x3a2f1c, text: 0xf0c078)
    case (.coral, false): Tones(fill: 0xf2765f, soft: 0xfbe0d9, text: 0xb03a24)
    case (.coral, true): Tones(fill: 0xf2765f, soft: 0x3d231d, text: 0xff9f8c)
    case (.pink, false): Tones(fill: 0xf07ab4, soft: 0xfbe1ee, text: 0xa8286a)
    case (.pink, true): Tones(fill: 0xf07ab4, soft: 0x3b2030, text: 0xf8a9d0)
    case (.blue, false): Tones(fill: 0x5d9cf2, soft: 0xdfe9fa, text: 0x1d5bb8)
    case (.blue, true): Tones(fill: 0x5d9cf2, soft: 0x1d2a3e, text: 0x93bdf7)
    case (.green, false): Tones(fill: 0x3fb97c, soft: 0xd9f0e2, text: 0x15704a)
    case (.green, true): Tones(fill: 0x3fb97c, soft: 0x1a3227, text: 0x7fd8aa)
    case (.purple, false): Tones(fill: 0xa88bef, soft: 0xebe4fb, text: 0x6338c2)
    case (.purple, true): Tones(fill: 0xa88bef, soft: 0x2a2341, text: 0xc6b3f7)
    }
  }
}
