public struct TripStartDraft: Equatable, Sendable {
  public private(set) var pending: Int?
  private var sent: Int?
  private var waiting: Int?

  public init() {}

  public func shown(stored: Int) -> Int { pending ?? stored }

  public mutating func choose(_ minutes: Int) { pending = minutes }

  public mutating func send() -> Int? {
    guard let pending, pending != sent, pending != waiting else { return nil }
    waiting = nil
    sent = pending
    return pending
  }

  public mutating func settle(saved: Int?, stored: Int) {
    guard let sent else { return }
    self.sent = nil
    guard pending == sent else { return }
    if saved == sent, stored != sent { waiting = sent } else { pending = nil }
  }

  public mutating func storedChanged(saving: Bool) {
    if let waiting, pending == waiting, !saving { pending = nil }
    waiting = nil
  }
}
