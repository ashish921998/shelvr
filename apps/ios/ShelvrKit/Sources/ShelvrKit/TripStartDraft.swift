public struct TripStartDraft: Equatable, Sendable {
  public private(set) var pending: Int?
  private var sent: Int?
  private var waiting: Int?
  private var earlier: Set<Int> = []

  public init() {}

  public func shown(stored: Int) -> Int { pending ?? stored }

  public mutating func choose(_ minutes: Int) { pending = minutes }

  public mutating func send() -> Int? {
    guard let pending, pending != sent, pending != waiting else { return nil }
    if let sent { earlier.insert(sent) }
    if let waiting { earlier.insert(waiting) }
    waiting = nil
    sent = pending
    return pending
  }

  public mutating func settle(saved: Int?, stored: Int) {
    guard let sent else { return }
    self.sent = nil
    guard pending == sent else {
      earlier.insert(sent)
      return
    }
    if saved == sent, stored != sent { waiting = sent } else { clear() }
  }

  public mutating func storedChanged(to stored: Int) {
    guard let waiting, stored == waiting || !earlier.contains(stored) else { return }
    self.waiting = nil
    earlier = []
    if pending == waiting { pending = nil }
  }

  private mutating func clear() {
    pending = nil
    earlier = []
  }
}
