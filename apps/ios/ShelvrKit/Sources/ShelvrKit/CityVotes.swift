import Combine
import ConvexMobile
import Foundation

public struct CityVotes: Decodable, Sendable {
  public struct Place: Decodable, Identifiable, Sendable {
    public let key: String
    public let name: String
    public let itemId: String
    public let picks: Int
    public let passes: Int
    public var id: String { key }
  }

  public let token: String
  public let voters: Int
  public let expiresAt: Double
  public let places: [Place]

  public func isOpen(at date: Date) -> Bool { expiresAt > date.timeIntervalSince1970 * 1000 }

  public func sameSelection(_ selected: [CityPlace], among index: CityVoteIndex) -> Bool {
    let matched = Set(places.compactMap { index.match($0) })
    return matched.count == places.count && matched == Set(selected)
  }
}

public struct CityVoteIndex: Sendable {
  private struct Key: Hashable, Sendable {
    let itemID: String
    let name: String
  }

  public let pins: [CityPlace]
  private var bySave: [Key: [CityPlace]] = [:]
  private var byName: [String: [CityPlace]] = [:]

  public init(_ places: [CityPlace]) {
    var seen = Set<CityPlace>()
    pins = places.filter { seen.insert($0).inserted }
    for pin in pins {
      let name = PlaceIdentity.key(pin.name)
      bySave[Key(itemID: pin.itemID, name: name), default: []].append(pin)
      byName[name, default: []].append(pin)
    }
  }

  public func pin(for place: CityVotes.Place) -> CityPlace? {
    let key = Key(itemID: place.itemId, name: PlaceIdentity.key(place.name))
    guard let matches = bySave[key], matches.count == 1 else { return nil }
    return matches.first
  }

  func match(_ place: CityVotes.Place) -> CityPlace? {
    if let exact = pin(for: place) { return exact }
    guard let matches = byName[PlaceIdentity.key(place.name)], matches.count == 1 else { return nil }
    return matches.first
  }

  static func hasConflict(_ selected: [CityPlace]) -> Bool {
    var seen = Set<Key>()
    return selected.contains { !seen.insert(Key(itemID: $0.itemID, name: PlaceIdentity.key($0.name))).inserted }
  }
}

extension Backend {
  public func cityVotes(_ city: String) -> some AsyncSequence<CityVotes?, any Error> {
    query("planShares:cityPlanVotes", with: ["city": city], as: CityVotes?.self)
  }

  public func shareCityPlaces(city: String, selected: [CityPlace]) async throws -> String {
    let choices: [ConvexEncodable?] = selected.map { pin in
      ["itemId": pin.itemID, "name": pin.name, "why": ""] as [String: ConvexEncodable?]
    }
    let space: String = try await client.mutation("spaces:ensureCitySpace", with: ["city": city])
    return try await client.mutation("planShares:createPlanShare", with: ["city": city, "spaceId": space, "places": choices])
  }
}

extension CityVotes {
  public var agreed: [Place] {
    places.filter { unanimous($0) }
  }

  public var remaining: [Place] {
    places.filter { !unanimous($0) }.sorted { $0.picks > $1.picks }
  }

  public func unanswered(_ place: Place) -> Int {
    max(0, voters - place.picks - place.passes)
  }

  private func unanimous(_ place: Place) -> Bool {
    voters >= 2 && place.picks == voters && place.passes == 0
  }
}
