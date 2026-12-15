import Foundation
import Testing
@testable import ShelvrKit

private func readySave(_ cities: [String], _ pins: String) throws -> LibrarySave {
  let names = cities.map { "\"\($0)\"" }.joined(separator: ",")
  return try JSONDecoder().decode(LibrarySave.self, from: Data(#"{"_id":"a","_creationTime":1,"status":"ready","cities":[\#(names)],"placePins":[\#(pins)]}"#.utf8))
}

@Test func spotRevealShowsEveryPlaceAcrossCitiesTopCityFirst() throws {
  let save = try readySave(["A", "B"], """
    {"name":"12 Main Street","city":"A","lat":0,"lng":1},{"name":"Solo","city":"A","lat":0,"lng":2},
    {"name":"First","city":"B","lat":1,"lng":1},{"name":"Legacy","lat":2,"lng":1},{"name":"Second","city":"b ","lat":1,"lng":2}
    """)
  guard case let .spots(cities, pins) = SaveSpotReveal.result(save: save, loaded: true, waited: 20, readyFor: 0) else {
    Issue.record("Missing spots"); return
  }
  #expect(cities == ["B", "A"])
  #expect(pins.map(\.name) == ["First", "Second", "Solo"])
  #expect(SaveSpotReveal.city(of: pins[1], in: cities) == "B")
  #expect(SaveSpotReveal.city(of: pins[2], in: cities) == "A")
  #expect(SaveSpotReveal.city(of: EditablePlace(name: "Legacy", city: nil, lat: 2, lng: 1, appleId: nil, category: nil), in: cities) == "B")
  #expect(SaveSpotReveal.city(of: nil, in: cities) == "B")
  #expect(SaveSpotReveal.result(save: nil, loaded: false, waited: 24, readyFor: 0) == .finding)
  #expect(SaveSpotReveal.result(save: nil, loaded: false, waited: 25, readyFor: 0) == .map)
}

@Test func spotRevealKeepsASingleCitySaveAsItWas() throws {
  let save = try readySave(["Lisbon"], """
    {"name":"Cafe","city":"Lisbon","lat":1,"lng":1},{"name":"No city","lat":1,"lng":2},{"name":"Bar","city":"lisbon","lat":1,"lng":3}
    """)
  #expect(SaveSpotReveal.result(save: save, loaded: true, waited: 0, readyFor: 0)
    == .spots(["Lisbon"], save.placePins ?? []))
}

@Test func spotRevealLeavesOutPlacesItCannotPinOrRemove() throws {
  let save = try readySave(["A", "B"], #"{"name":"Unmapped","city":"A"},{"name":"Half","city":"B","lat":1}"#)
  #expect(SaveSpotReveal.result(save: save, loaded: true, waited: 0, readyFor: 5) == .finding)
  #expect(SaveSpotReveal.result(save: save, loaded: true, waited: 0, readyFor: 10) == .map)
  #expect(!SaveSpotReveal.worthOpening(save))
  let cityless = try readySave(["A", "B"], #"{"name":"Somewhere","lat":1,"lng":1}"#)
  #expect(SaveSpotReveal.result(save: cityless, loaded: true, waited: 0, readyFor: 10) == .map)
}

@Test func spotRevealGivesTheSameAnswerWhenReopened() throws {
  let save = try readySave(["A", "B", "C"], """
    {"name":"One","city":"C","lat":3,"lng":1},{"name":"Two","city":"A","lat":1,"lng":1},
    {"name":"Three","city":"B","lat":2,"lng":1},{"name":"Four","city":"A","lat":1,"lng":2}
    """)
  let first = SaveSpotReveal.result(save: save, loaded: true, waited: 0, readyFor: 0)
  for _ in 0..<20 { #expect(SaveSpotReveal.result(save: save, loaded: true, waited: 30, readyFor: 30) == first) }
  #expect(first == .spots(["A", "C", "B"], [1, 3, 0, 2].map { (save.placePins ?? [])[$0] }))
  #expect(SaveSpotReveal.worthOpening(save))
}

@Test func aSharedSaveIsWorthOpeningOnlyWhileReadingOrWithSpots() throws {
  func save(_ json: String) throws -> LibrarySave {
    try JSONDecoder().decode(LibrarySave.self, from: Data(#"{"_id":"a","_creationTime":1,"# .utf8 + Data(json.utf8)))
  }
  #expect(SaveSpotReveal.worthOpening(try save(#""status":"processing"}"#)))
  #expect(SaveSpotReveal.worthOpening(try save(#""status":"ready","cities":["B"],"placePins":[{"name":"First","city":"B","lat":1,"lng":1}]}"#)))
  #expect(!SaveSpotReveal.worthOpening(try save(#""status":"ready","cities":["B"]}"#)))
  #expect(!SaveSpotReveal.worthOpening(try save(#""status":"failed"}"#)))
  #expect(!SaveSpotReveal.worthOpening(nil))
}
