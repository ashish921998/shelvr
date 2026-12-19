import Foundation

public struct CityShortlist: Sendable {
  public static let limit = 5
  private static let suggestedCount = 3
  private var edited = false
  private var restored: (token: String, pins: [String: CityPlace])?
  public private(set) var index: CityVoteIndex
  public private(set) var places: [CityPlace]
  public private(set) var picks: [CityPlace]

  public init(index: CityVoteIndex, votes: CityVotes?, now: Date = .now) {
    self.index = index
    places = index.pins
    picks = Array(index.pins.prefix(Self.suggestedCount))
    restore(votes, now: now)
  }

  public mutating func restore(_ votes: CityVotes?, now: Date = .now) {
    guard !edited, let votes, votes.isOpen(at: now) else { return }
    let previous = restored?.token == votes.token ? restored?.pins : nil
    let resolved = votes.resolve { entry in
      let candidates = index.candidates(for: entry)
      let current = previous?[entry.key].flatMap { index.refreshedPin(for: $0) }
      guard let preferred = current ?? candidates.first(where: { $0.name == entry.name }) else { return candidates }
      return [preferred] + candidates.filter { $0 != preferred }
    }
    restored = (votes.token, resolved)
    let selected = Set(resolved.values)
    let matched = index.pins.filter { selected.contains($0) }
    guard !matched.isEmpty else { return }
    picks = Array(matched.prefix(Self.limit))
    showPicksFirst()
  }

  public mutating func updatePlaces(_ next: CityVoteIndex, votes: CityVotes?) {
    index = next
    var seen = Set<CityPlace>()
    picks = picks.compactMap { next.refreshedPin(for: $0) }.filter { seen.insert($0).inserted }
    places = next.pins
    showPicksFirst()
    restore(votes)
  }

  public var hasVoteConflict: Bool { CityVoteIndex.hasConflict(picks) }

  public var canShuffle: Bool { places.count > Self.suggestedCount }

  public mutating func toggle(_ place: CityPlace) {
    if let index = picks.firstIndex(of: place) {
      picks.remove(at: index)
    } else if picks.count < Self.limit, places.contains(place) {
      picks.append(place)
    } else { return }
    edited = true
  }

  public mutating func shuffle() {
    guard canShuffle else { return }
    edited = true
    var pool = places.shuffled()
    if let index = pool.firstIndex(where: { !picks.contains($0) }) {
      pool.swapAt(0, index)
    }
    picks = Array(pool.prefix(Self.suggestedCount))
    showPicksFirst()
  }

  private mutating func showPicksFirst() {
    places = picks + places.filter { !picks.contains($0) }
  }

  public func pick(excluding previous: CityPlace? = nil) -> CityPlace? {
    picks.filter { $0 != previous }.randomElement() ?? picks.first
  }
}
