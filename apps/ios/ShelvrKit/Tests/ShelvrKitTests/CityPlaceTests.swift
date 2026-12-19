import Foundation
import Testing
@testable import ShelvrKit

@Test func cityGroupsNearbyRepeatedNamesAndAppleAliasesButKeepsDistinctVenues() throws {
  let data = Data("""
    [{"_id":"save","_creationTime":0,"status":"ready","placePins":[
      {"name":"Café","lat":1,"lng":1},{"name":"Cafe","lat":1,"lng":1.001,"appleId":"a"},
      {"name":"Side door","lat":1,"lng":1,"appleId":"a"},{"name":"Side Door","lat":1,"lng":1},
      {"name":"Cafe","lat":1,"lng":1.001,"appleId":"b"},{"name":"Cafe","lat":2,"lng":2}
    ]}]
    """.utf8)
  let pins = CityPlace.pins(in: try JSONDecoder().decode([LibrarySave].self, from: data))
  #expect(pins.map(\.name) == ["Café", "Cafe", "Cafe"])
  #expect(pins.map(\.appleID) == ["a", "b", nil])
  var list = CityShortlist(index: CityVoteIndex(pins), votes: nil)
  #expect(list.places == pins)
  #expect(list.picks == pins)
  #expect(list.hasVoteConflict)
  list.toggle(pins[0])
  list.toggle(pins[2])
  #expect(list.pick() == pins[1])
  #expect(!list.hasVoteConflict)
}

@Test func cityPinsKeepTheFirstSavesCategoryAndAppleID() throws {
  let data = Data("""
    [{"_id":"guide","_creationTime":0,"status":"ready","placePins":[
      {"name":"Jo's Coffee","lat":30.2511,"lng":-97.7493,"appleId":"jo","category":"Cafe"}]},
     {"_id":"itinerary","_creationTime":0,"status":"ready","placePins":[
      {"name":"Jo's Coffee","lat":30.2511,"lng":-97.7493,"appleId":"jo","category":"Store"},
      {"name":"Mini Art Austin","lat":30.2441,"lng":-97.7587}]}]
    """.utf8)
  let pins = CityPlace.pins(in: try JSONDecoder().decode([LibrarySave].self, from: data))
  #expect(pins.map(\.itemID) == ["guide", "itinerary"])
  #expect(pins.map(\.category) == ["Cafe", nil])
  #expect(pins.map(\.mapPlace.appleId) == ["jo", nil])
}

@Test func aBallotStillFindsItsOriginalSaveBehindANewerDuplicate() throws {
  let data = Data("""
    [{"_id":"new","_creationTime":3,"status":"ready","placePins":[
      {"name":"Cafe","appleId":"a","lat":1,"lng":1},{"name":"Cafe","appleId":"b","lat":2,"lng":2}]},
     {"_id":"old","_creationTime":2,"status":"ready","placePins":[{"name":"Café","appleId":"a","lat":1,"lng":1}]}]
    """.utf8)
  let saves = try JSONDecoder().decode([LibrarySave].self, from: data)
  let votes = CityVotes(token: "example", voters: 1, expiresAt: Date.distantFuture.timeIntervalSince1970 * 1000,
    places: [.init(key: "p0", name: "Café", itemId: "old", picks: 1, passes: 0)])
  let index = CityVoteIndex(saves: saves)
  let list = CityShortlist(index: index, votes: votes)
  #expect(list.picks.map(\.appleID) == ["a"])
  #expect(votes.sameSelection(list.picks, among: index))
  #expect(!votes.sameSelection([index.pins[1]], among: index))
  let deleted = CityVoteIndex(saves: saves.filter { $0.id != "old" })
  #expect(index.pins == deleted.pins)
  #expect(index != deleted)
  #expect(!votes.sameSelection([index.pins[0]], among: deleted))
}

@Test func overlappingSavesRequireOneDistinctPickForEachBallotEntry() throws {
  let data = Data("""
    [{"_id":"b","_creationTime":3,"status":"ready","placePins":[{"name":"Café","appleId":"b","lat":2,"lng":2}]},
     {"_id":"a","_creationTime":2,"status":"ready","placePins":[{"name":"Cafe","appleId":"a","lat":1,"lng":1}]},
     {"_id":"guide","_creationTime":1,"status":"ready","placePins":[
      {"name":"Cafe","appleId":"a","lat":1,"lng":1},{"name":"Café","appleId":"b","lat":2,"lng":2}]}]
    """.utf8)
  let index = CityVoteIndex(saves: try JSONDecoder().decode([LibrarySave].self, from: data))
  let votes = CityVotes(token: "example", voters: 1, expiresAt: Date.distantFuture.timeIntervalSince1970 * 1000, places: [
    .init(key: "p0", name: "Café", itemId: "guide", picks: 1, passes: 0),
    .init(key: "p1", name: "Cafe", itemId: "a", picks: 1, passes: 0)
  ])
  let list = CityShortlist(index: index, votes: votes)
  #expect(list.picks.count == 2)
  #expect(votes.sameSelection(list.picks, among: index))
}

@Test func aPlaceSheetListsOnlySavesOfThatBranch() throws {
  let data = Data("""
    [{"_id":"same","_creationTime":0,"status":"ready","placePins":[{"name":"Starbucks","lat":41.39,"lng":2.17,"appleId":"a"}]},
     {"_id":"branch","_creationTime":0,"status":"ready","placePins":[{"name":"Starbucks","lat":41.39,"lng":2.17,"appleId":"b"}]},
     {"_id":"legacy","_creationTime":0,"status":"ready","placePins":[{"name":" starbucks ","lat":41.391,"lng":2.17}]},
     {"_id":"far","_creationTime":0,"status":"ready","placePins":[{"name":"Starbucks","lat":41.5,"lng":2.17}]},
     {"_id":"nowhere","_creationTime":0,"status":"ready","placePins":[{"name":"Starbucks"}]}]
    """.utf8)
  let saves = try JSONDecoder().decode([LibrarySave].self, from: data)
  let place = MapPlace(source: .saved(itemID: "same"), name: "Starbucks", lat: 41.39, lng: 2.17, appleId: "a",
    city: "Barcelona", category: nil, cuisine: nil, kinds: [])
  #expect(place.saves(among: saves).map(\.id) == ["same", "legacy"])
}

@Test func secondarySourceSaveIsReachableAfterVenueMerging() throws {
  let data = Data("""
    [{"_id":"a","_creationTime":0,"status":"ready","placePins":[{"name":"Cafe","lat":1,"lng":1}]},
     {"_id":"b","_creationTime":0,"status":"ready","placePins":[{"name":"Cafe","lat":1,"lng":1}]}]
    """.utf8)
  let saves = try JSONDecoder().decode([LibrarySave].self, from: data)
  let pins = CityPlace.pins(in: saves)
  #expect(pins.map(\.itemID) == ["a"])
  #expect(CityPlace.remainingSaves(saves, pins: pins).map(\.id) == ["b"])
}
@Test func swappingStopsKeepsASavedAnchorAndCyclesNearestValidVenues() throws {
  let data = Data("""
    {"city":"City","status":"ready","kind":"classic","evenings":[{"first":0,"second":1}],"stops":[
      {"name":"First","lat":0,"lng":0,"slot":"first","source":"save"},
      {"name":"Second","lat":0,"lng":0.001,"slot":"second","source":"suggested"},
      {"name":"Nearest","lat":0,"lng":0.002,"slot":"first","source":"save"},
      {"name":"Further","lat":0,"lng":0.004,"slot":"first","source":"save"},
      {"name":"Two suggestions","lat":0,"lng":0.001,"slot":"first","source":"suggested"},
      {"name":"Too far","lat":0,"lng":1,"slot":"first","source":"save"}]}
    """.utf8)
  let date = try JSONDecoder().decode(CityDate.self, from: data)
  let start = try #require(date.evenings.first)
  #expect(date.swap(start, first: true, tried: [])?.first == 2)
  #expect(date.swap(start, first: true, tried: [2])?.first == 3)
  #expect(date.swap(start, first: true, tried: [2, 3])?.first == 2)
  #expect(date.nextRound([0, 2], from: 3, to: 2).isEmpty)
  #expect(date.nextRound([0], from: 2, to: 3) == [0, 2])
  #expect(date.swap(start, first: false, tried: []) == nil)
}

@Test func voteReuseRequiresTheSameUniquePlacesAndAnUnexpiredLink() throws {
  let data = Data("""
    {"token":"sample","voters":1,"expiresAt":1000,"places":[
      {"key":"p0","name":"Café","itemId":"a","picks":1,"passes":0}]}
    """.utf8)
  let votes = try JSONDecoder().decode(CityVotes.self, from: data)
  let exact = CityPlace(itemID: "a", name: "Cafe", lat: 0, lng: 0)
  let replacement = CityPlace(itemID: "b", name: "Cafe", lat: 0, lng: 0)
  #expect(votes.sameSelection([exact, exact], among: CityVoteIndex([exact])))
  let extra = CityPlace(itemID: "c", name: "Museum", lat: 1, lng: 1)
  #expect(!votes.sameSelection([exact, extra], among: CityVoteIndex([exact, extra])))
  #expect(votes.sameSelection([exact], among: CityVoteIndex([exact, extra])))
  #expect(!votes.sameSelection([replacement], among: CityVoteIndex([replacement])))
  #expect(!votes.sameSelection([replacement], among: CityVoteIndex([exact, replacement])))
  #expect(votes.isOpen(at: Date(timeIntervalSince1970: 0.9)))
  #expect(!votes.isOpen(at: Date(timeIntervalSince1970: 1)))
}

@Test func swiftUsesTheCityVoteAndDateResultsGeneratedByExpo() throws {
  struct Vectors: Decodable {
    struct Expected: Decodable {
      let keys: [String]
      let same: [Bool]
      let swaps: [Int?]
    }
    let pins: [CityPlace]
    let link: CityVotes
    let cases: [[Int]]
    let date: CityDate
    let rounds: [[Int]]
    let expected: Expected
  }
  let url = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../../TestData/city-rules.json")
  let vectors = try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: url))
  #expect(vectors.pins.map { PlaceIdentity.key($0.name) } == vectors.expected.keys)
  #expect(vectors.cases.map { indices in
    vectors.link.sameSelection(indices.map { vectors.pins[$0] }, among: CityVoteIndex(vectors.pins))
  } == vectors.expected.same)
  let evening = try #require(vectors.date.evenings.first)
  #expect(vectors.rounds.map { vectors.date.swap(evening, first: true, tried: Set($0))?.first } == vectors.expected.swaps)
}

@Test func cityMapCardIncludesVisitedOutliersAndKeepsPinsInsideTheFrame() {
  let pins = [(40.0, -72.0), (40.002, -72.0), (40.004, -72.0), (43.0, -74.0)].enumerated().map { i, point in
    CityPlace(itemID: String(i), name: String(i), lat: point.0, lng: point.1, appleID: nil)
  }
  let nearby = CityPlace.cardPoints(pins, visited: [], width: 200, height: 300)
  #expect(nearby.count == 3)
  let marked = CityPlace.cardPoints(pins, visited: [pins[3]], width: 200, height: 300)
  #expect(marked.first?.pin == pins[3])
  #expect(marked.count == 4)
  #expect(marked.allSatisfy { (15.99...184.01).contains($0.x) && (15.99...284.01).contains($0.y) })
}

@Test func cityMapOpensOnTheCityAndLeavesAFarPlaceOutOfTheFrame() {
  let places = { (points: [(Double, Double)]) in
    points.enumerated().map { i, point in CityPlace(itemID: String(i), name: String(i), lat: point.0, lng: point.1) }
  }
  let austin = places([(30.2511, -97.7493), (30.2466, -97.7512), (30.2445, -97.752), (30.2517, -97.7491),
    (30.2441, -97.7587), (30.3532, -97.7255)])
  #expect(CityPlace.framed(austin) == Array(austin.prefix(5)))
  let la = places([(34.0522, -118.2437), (34.0195, -118.4912), (34.1016, -118.3267), (33.985, -118.4695),
    (34.0736, -118.4004)])
  #expect(CityPlace.framed(la) == la)
  #expect(CityPlace.framed([austin[0], austin[5]]) == [austin[0], austin[5]])
}

@Test func cityPlanningActionsKeepTheSelectedCityWithoutPreselectingADay() {
  let city = "San Francisco"
  #expect(AppLink.plan(.evening(nil), city: city) == AppLink("/date-plan?city=San%20Francisco"))
  #expect(AppLink.plan(.trip(nil), city: city) == AppLink("/new-trip?city=San%20Francisco"))
}
