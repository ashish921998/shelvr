import Foundation
import Testing
@testable import ShelvrKit

private struct SeededGenerator: RandomNumberGenerator {
  var state: UInt64

  init(seed: UInt64) { state = seed == 0 ? 0x9E37_79B9_7F4A_7C15 : seed }

  mutating func next() -> UInt64 {
    state ^= state << 13
    state ^= state >> 7
    state ^= state << 17
    return state
  }
}

private let cases = 200

private func cases(_ body: (inout SeededGenerator, Int) throws -> Void) rethrows {
  for index in 0..<cases {
    var generator = SeededGenerator(seed: UInt64(index + 1) &* 0x1234_5678_9ABC_DEF1)
    try body(&generator, index)
  }
}

private func pick<T>(_ options: [T], _ generator: inout SeededGenerator) -> T {
  options[Int.random(in: 0..<options.count, using: &generator)]
}

private func json(_ value: Any) throws -> Data {
  try JSONSerialization.data(withJSONObject: value)
}

@Suite("Saved stops and search results") struct SearchAndStopProperties {
  private func eveningStop(_ fields: [String: Any]) throws -> EveningStop {
    var all: [String: Any] = ["slot": "first", "source": "saved"]
    all.merge(fields) { $1 }
    return try JSONDecoder().decode(EveningStop.self, from: json(all))
  }

  private func savedStop(_ fields: [String: Any]) throws -> SavedDatePlan.Stop {
    try JSONDecoder().decode(SavedDatePlan.Stop.self, from: json(fields))
  }

  @Test func twoStopsMatchOnlyWithTheSameCoordinatesAndAppleIdOrNameWhenThereIsNoId() throws {
    var same = 0
    var different = 0
    try cases { generator, index in
      let names = ["Joe's", "Bar Nine", "Cafe"]
      let ids: [String?] = [nil, "A1", "A2"]
      let coordinates = [(25.7, -80.1), (25.7, -80.2), (40.0, -74.0)]
      let mine = (name: pick(names, &generator), id: pick(ids, &generator), at: pick(coordinates, &generator))
      let theirs = (name: pick(names, &generator), id: pick(ids, &generator), at: pick(coordinates, &generator))
      var saved: [String: Any] = ["name": mine.name, "lat": mine.at.0, "lng": mine.at.1]
      if let id = mine.id { saved["appleId"] = id }
      var evening: [String: Any] = ["name": theirs.name, "lat": theirs.at.0, "lng": theirs.at.1]
      if let id = theirs.id { evening["appleId"] = id }
      let sameSpot = mine.at == theirs.at
      let sameIdentity = mine.id != nil && theirs.id != nil ? mine.id == theirs.id : mine.name == theirs.name
      let expected = sameSpot && sameIdentity
      let matched = try savedStop(saved).matches(eveningStop(evening))
      #expect(matched == expected, "case \(index)")
      if expected { same += 1 } else { different += 1 }
    }
    #expect(same > 0)
    #expect(different > 0)
  }

  @Test func aStopWithNoAppleIdMatchesItsSavedCopyWhateverSpacingTheServerTidiedAway() throws {
    let spaces = ["  ", "\t", "\u{00A0}", "\u{2009}", "\u{3000}", "\u{FEFF}", " \n "]
    let notSpaces = ["\u{001F}", "\u{180E}", "\u{200B}", "x"]
    let words = ["Joe's", "Bar", "Nine", "Café", "日本", "🍜"]
    var sawLong = false
    var sawOther = false
    try cases { generator, index in
      let count = Int.random(in: 1...30, using: &generator)
      let chosen = (0..<count).map { _ in pick(words, &generator) }
      let typed = (Bool.random(using: &generator) ? pick(spaces, &generator) : "")
        + chosen.joined(separator: pick(spaces + [" "], &generator))
        + (Bool.random(using: &generator) ? pick(spaces, &generator) : "")
      let tidy = chosen.joined(separator: " ")
      let stored = Array(tidy.utf16.prefix(80))
      let storedName = String(decoding: stored, as: UTF16.self)
      guard storedName.utf16.elementsEqual(stored) else { return }
      sawLong = sawLong || stored.last == 0x20
      let at: [String: Any] = ["lat": 41.39, "lng": 2.17]
      let saved = try savedStop(at.merging(["name": storedName]) { $1 })
      #expect(saved.matches(try eveningStop(at.merging(["name": typed]) { $1 })), "case \(index)")
      if tidy.utf16.count < 79 {
        sawOther = true
        let other = typed + pick(notSpaces, &generator)
        #expect(!saved.matches(try eveningStop(at.merging(["name": other]) { $1 })), "case \(index)")
      }
    }
    #expect(sawLong && sawOther)
  }

  @Test func aSavedPlanMatchesItsEveningInOrderAndAsASetInAnyOrder() throws {
    try cases { generator, index in
      let count = Int.random(in: 1...5, using: &generator)
      let stops: [[String: Any]] = (0..<count).map { index in
        var stop: [String: Any] = ["name": "Stop \(index)", "lat": 25.0 + Double(index), "lng": -80.0]
        if Bool.random(using: &generator) { stop["appleId"] = "id\(index)" }
        return stop
      }
      let plan = try JSONDecoder().decode(
        SavedDatePlan.self, from: json(["_id": "p", "city": "Miami", "date": "2026-12-01", "stops": stops]))
      let evening = try stops.map { try eveningStop($0) }
      #expect(plan.matches(evening), "case \(index)")
      #expect(plan.hasSamePlaces(evening.shuffled(using: &generator)), "case \(index)")
      if count > 1 {
        #expect(!plan.matches(Array(evening.dropLast())), "case \(index)")
        let reversed = Array(evening.reversed())
        #expect(!plan.matches(reversed), "case \(index)")
        #expect(plan.hasSamePlaces(reversed), "case \(index)")
      }
      let elsewhere = try eveningStop(["name": "Elsewhere", "lat": 10.0, "lng": 10.0])
      let replaced = Array(evening.dropLast()) + [elsewhere]
      #expect(!plan.matches(replaced), "case \(index)")
      #expect(!plan.hasSamePlaces(replaced), "case \(index)")
    }
  }

  @Test func displayedSearchResultsAlwaysBelongToTheCurrentQueryAndCity() {
    var shown = 0
    var hidden = 0
    cases { generator, index in
      let queries = ["pizza", "cafe", "", "Pizza"]
      let cities: [String?] = [nil, "Miami", "Rome"]
      let query = pick(queries, &generator)
      let city = pick(cities, &generator)
      let term = pick(queries, &generator)
      let scope = pick(cities, &generator)
      let rows = [LibrarySave.placeholder(title: "row", city: "Miami")]
      let state: LibrarySearchState
      switch Int.random(in: 0..<3, using: &generator) {
      case 0: state = .loading
      case 1: state = .items(term, rows, city: scope)
      default: state = .failure(term, city: scope)
      }
      let current = term == query && scope == city
      switch (state, state.display(for: query, city: city)) {
      case (.items, .items(let displayed)):
        #expect(current, "case \(index)")
        #expect(displayed.map(\._id) == rows.map(\._id), "case \(index)")
        shown += 1
      case (.failure, .failure):
        #expect(current, "case \(index)")
        shown += 1
      case (.loading, .loading):
        hidden += 1
      case (_, .loading):
        #expect(!current, "case \(index)")
        hidden += 1
      default:
        Issue.record("a result for another query or city was shown")
      }
    }
    #expect(shown > 0)
    #expect(hidden > 0)
  }

  private func place(_ index: Int, _ generator: inout SeededGenerator) -> MapPlace {
    let words = ["joe", "cafe", "pizza", "bar"]
    let name = (0..<Int.random(in: 1...3, using: &generator)).map { _ in pick(words, &generator) }.joined(separator: " ")
    let cased = Bool.random(using: &generator) ? name.capitalized : name
    let saved = Bool.random(using: &generator)
    let apple: String? = Bool.random(using: &generator) ? "apple\(Int.random(in: 0..<6, using: &generator))" : nil
    return MapPlace(
      source: saved ? .saved(itemID: "item\(index)") : .discover(placeID: "p\(index)", features: []),
      name: cased, lat: 25 + Double(index) * 0.01, lng: -80, appleId: apple, city: "Miami",
      category: nil, cuisine: nil, kinds: [])
  }

  private func words(_ text: String) -> [String] {
    text.lowercased().split(whereSeparator: \.isWhitespace).map(String.init)
  }

  @Test func mapSearchKeepsEveryNearbyMatchPutsExactNamesFirstAndKeepsOrderOtherwise() {
    var exactSeen = 0
    var reordered = 0
    cases { generator, index in
      let local = (0..<Int.random(in: 0...8, using: &generator)).map { place($0, &generator) }
      let catalog = (0..<Int.random(in: 0...5, using: &generator)).map { place(100 + $0, &generator) }
        .filter { $0.appleId != nil }
      let query = Bool.random(using: &generator) && !local.isEmpty ? pick(local, &generator).name : pick(["joe", "cafe", "pizza bar", "Joe Cafe"], &generator)
      let result = MapPlace.search(local, catalog: catalog, query: query)
      let terms = words(query)
      let isExact = { (place: MapPlace) in self.words(place.name) == terms }

      #expect(Set(result.map(\.id)).count == result.count, "case \(index)")
      let known = Set((local + catalog).map(\.id))
      #expect(result.allSatisfy { known.contains($0.id) }, "case \(index)")
      let nearby = MapPlace.search(local, query: query)
      #expect(Set(nearby.map(\.id)).isSubset(of: Set(result.map(\.id))), "case \(index)")
      let firstOther = result.firstIndex { !isExact($0) } ?? result.count
      #expect(result[firstOther...].allSatisfy { !isExact($0) }, "case \(index)")
      if result.contains(where: isExact) { exactSeen += 1 }

      if catalog.isEmpty {
        let expected = nearby.filter(isExact) + nearby.filter { !isExact($0) }
        #expect(result.map(\.id) == expected.map(\.id), "case \(index)")
        if expected.map(\.id) != nearby.map(\.id) { reordered += 1 }
      }
    }
    #expect(exactSeen > 0)
    #expect(reordered > 0)
  }
}
