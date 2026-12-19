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
    let matched = Set(places.compactMap { index.ballotPin(for: $0) }.map(CityVoteIndex.Key.init))
    let selection = Set(selected)
    let keys = Set(selection.map(CityVoteIndex.Key.init))
    return matched.count == places.count && keys.count == selection.count && keys == matched
  }
}

public struct CityVoteIndex: Sendable {
  fileprivate struct Key: Hashable, Sendable {
    let itemID: String
    let name: String

    init(itemID: String, name: String) {
      self.itemID = itemID
      self.name = PlaceIdentity.key(name)
    }

    init(_ pin: CityPlace) {
      self.init(itemID: pin.itemID, name: pin.name)
    }
  }

  public let pins: [CityPlace]
  private var bySave: [Key: [CityPlace]] = [:]
  private var byName: [String: [CityPlace]] = [:]

  public init(_ places: [CityPlace]) {
    var seen = Set<CityPlace>()
    pins = places.filter { seen.insert($0).inserted }
    for pin in pins {
      let key = Key(pin)
      bySave[key, default: []].append(pin)
      byName[key.name, default: []].append(pin)
    }
  }

  public func pin(for place: CityVotes.Place) -> CityPlace? {
    let key = Key(itemID: place.itemId, name: place.name)
    guard let matches = bySave[key], matches.count == 1 else { return nil }
    return matches.first
  }

  public func refreshedPin(for pin: CityPlace) -> CityPlace? {
    guard let candidates = bySave[Key(pin)] else { return nil }
    if let id = pin.appleID, let exact = candidates.first(where: { $0.appleID == id }) { return exact }
    let matches = candidates.filter {
      $0.lat == pin.lat && $0.lng == pin.lng && (pin.appleID == nil || $0.appleID == nil)
    }
    return matches.count == 1 ? matches.first : nil
  }

  func ballotPin(for place: CityVotes.Place) -> CityPlace? {
    let key = Key(itemID: place.itemId, name: place.name)
    if let matches = bySave[key] {
      return matches.first { $0.name == place.name } ?? matches.first
    }
    guard let matches = byName[key.name], matches.count == 1 else { return nil }
    return matches.first
  }

  static func hasConflict(_ selected: [CityPlace]) -> Bool {
    var seen = Set<Key>()
    return selected.contains { !seen.insert(Key($0)).inserted }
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
