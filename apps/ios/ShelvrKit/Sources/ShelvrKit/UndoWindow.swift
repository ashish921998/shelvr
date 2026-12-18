import Foundation

public enum UndoWindow {
  public static func expiry(after seconds: Int, voiceOver: Bool, switchControl: Bool) -> Duration? {
    voiceOver || switchControl ? nil : .seconds(seconds)
  }

  public static func announcement(_ message: String, copy: Copy) -> String {
    [message, copy("common.undo")].joined(separator: ", ")
  }
}

public struct TripUndoPlacement: Equatable, Sendable {
  public let day: Int
  public private(set) var landed: Bool

  public init(day: Int, now: Int?) {
    self.day = day
    landed = now == day
  }

  public func shows(_ now: Int?) -> Bool { now == day }

  public mutating func keeps(_ now: Int?) -> Bool {
    if now == day { landed = true }
    return now == day || !landed
  }
}
