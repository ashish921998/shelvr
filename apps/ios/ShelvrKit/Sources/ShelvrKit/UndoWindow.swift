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
  public let from: Int
  public let shown: Int?
  public private(set) var landed = false
  private var waiting = false

  public init(day: Int, from: Int, shown: Int? = nil) {
    self.day = day
    self.from = from
    self.shown = shown
  }

  public func shows(_ now: Int?) -> Bool { now == day }

  public mutating func offered(_ now: Int?) -> Bool {
    waiting = now == day && now == shown && from != day
    return waiting || keeps(now)
  }

  public mutating func keeps(_ now: Int?) -> Bool {
    if waiting, now == day { return true }
    waiting = false
    if now == day { landed = true }
    return now == day || (!landed && (now == nil || now == from || now == shown))
  }
}
