import Foundation

public struct CityShortlist: Sendable {
  public static let limit = 5
  private static let suggestedCount = 3
  public private(set) var places: [CityPlace]
  public private(set) var picks: [CityPlace]

  public init(places: [CityPlace], votes: CityVotes?, now: Date = .now) {
    let available = CityVotes.unique(places)
    self.places = available
    picks = Array(available.prefix(Self.suggestedCount))
    guard let votes, votes.isOpen(at: now) else { return }
    let matched = available.filter { votes.match($0, among: available) != nil }
    guard !matched.isEmpty else { return }
    picks = Array(matched.prefix(Self.limit))
    showPicksFirst()
  }

  public var canShuffle: Bool { places.count > Self.suggestedCount }

  public mutating func toggle(_ place: CityPlace) {
    if let index = picks.firstIndex(of: place) {
      picks.remove(at: index)
    } else if picks.count < Self.limit, places.contains(place) {
      picks.append(place)
    }
  }

  public mutating func shuffle() {
    guard canShuffle else { return }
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
