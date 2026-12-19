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
    let selection = Set(selected)
    guard selection.count == places.count, !CityVoteIndex.hasConflict(Array(selection)) else { return false }
    let matched = places.compactMap { index.candidates(for: $0).first(where: selection.contains) }
    return Set(matched) == selection
  }
}

public struct CityVoteIndex: Equatable, Sendable {
  private struct Key: Hashable, Sendable {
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
  private var byAppleID: [String: CityPlace] = [:]

  public init(saves: [LibrarySave]) {
    var merged = [(Key, Int)]()
    let places = CityPlace.pins(in: saves) { itemID, name, position in
      merged.append((Key(itemID: itemID, name: name), position))
    }
    self.init(places)
    for (key, position) in merged {
      let pin = places[position]
      if bySave[key]?.contains(pin) != true { bySave[key, default: []].append(pin) }
    }
  }

  public init(_ places: [CityPlace]) {
    var seen = Set<CityPlace>()
    pins = places.filter { seen.insert($0).inserted }
    for pin in pins {
      bySave[Key(pin), default: []].append(pin)
      if let id = pin.appleID { byAppleID[id] = pin }
    }
  }

  public func pin(for place: CityVotes.Place) -> CityPlace? {
    let key = Key(itemID: place.itemId, name: place.name)
    guard let matches = bySave[key], matches.count == 1, let pin = matches.first, Key(pin) == key else { return nil }
    return pin
  }

  public func refreshedPin(for pin: CityPlace) -> CityPlace? {
    if let id = pin.appleID, let exact = byAppleID[id] { return exact }
    guard let candidates = bySave[Key(pin)] else { return nil }
    let matches = candidates.filter {
      $0.lat == pin.lat && $0.lng == pin.lng && (pin.appleID == nil || $0.appleID == nil)
    }
    return matches.count == 1 ? matches.first : nil
  }

  fileprivate func candidates(for place: CityVotes.Place) -> [CityPlace] {
    bySave[Key(itemID: place.itemId, name: place.name)] ?? []
  }

  func ballotPin(for place: CityVotes.Place) -> CityPlace? {
    let matches = candidates(for: place)
    return matches.first { $0.name == place.name } ?? matches.first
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
