import Foundation
import Testing
@testable import ShelvrKit
import ShelvrInbox

private func readySave(_ cities: [String], _ pins: String) throws -> LibrarySave {
  let names = cities.map { "\"\($0)\"" }.joined(separator: ",")
  return try JSONDecoder().decode(LibrarySave.self, from: Data(#"{"_id":"a","_creationTime":1,"status":"ready","cities":[\#(names)],"placePins":[\#(pins)]}"#.utf8))
}

@Test func spotRevealShowsEveryPlaceAcrossCitiesTopCityFirst() throws {
  let save = try readySave(["A", "B"], """
    {"name":"Solo","city":"A","lat":0,"lng":2},
    {"name":"First","city":"B","lat":1,"lng":1},{"name":"Legacy","lat":2,"lng":1},{"name":"Second","city":"b ","lat":1,"lng":2}
    """)
  guard case let .spots(cities, pins, unplaced) = SaveSpotReveal.result(save: save, loaded: true, waited: 20, readyFor: 0) else {
    Issue.record("Missing spots"); return
  }
  #expect(cities == ["B", "A"])
  #expect(pins.map(\.name) == ["First", "Second", "Solo"])
  #expect(unplaced.map(\.name) == ["Legacy"])
  #expect(SaveSpotReveal.city(of: pins[1], in: cities) == "B")
  #expect(SaveSpotReveal.city(of: pins[2], in: cities) == "A")
  #expect(SaveSpotReveal.city(of: unplaced[0], in: cities) == nil)
  #expect(SaveSpotReveal.result(save: nil, loaded: false, waited: 24, readyFor: 0) == .finding)
  #expect(SaveSpotReveal.result(save: nil, loaded: false, waited: 25, readyFor: 0) == .map)
}

@Test func spotRevealKeepsASingleCitySaveAsItWas() throws {
  let save = try readySave(["Lisbon"], """
    {"name":"Cafe","city":"Lisbon","lat":1,"lng":1},{"name":"No city","lat":1,"lng":2},{"name":"Bar","city":"lisbon","lat":1,"lng":3}
    """)
  let filled = (save.placePins ?? []).map { EditablePlace(name: $0.name, city: $0.city ?? "Lisbon", lat: $0.lat, lng: $0.lng, appleId: $0.appleId, category: $0.category) }
  #expect(SaveSpotReveal.result(save: save, loaded: true, waited: 0, readyFor: 0) == .spots(["Lisbon"], filled, unplaced: []))
  guard case let .spots(cities, pins, _) = SaveSpotReveal.result(save: save, loaded: true, waited: 0, readyFor: 0) else {
    Issue.record("Missing spots"); return
  }
  #expect(pins.map { SaveSpotReveal.city(of: $0, in: cities) } == ["Lisbon", "Lisbon", "Lisbon"])
}

@Test func spotRevealWaitsForPlacesWithoutCoordinates() throws {
  let save = try readySave(["A", "B"], #"{"name":"Unmapped","city":"A"},{"name":"Half","city":"B","lat":1},{"name":"Bare"}"#)
  #expect(SaveSpotReveal.result(save: save, loaded: true, waited: 0, readyFor: 5) == .finding)
  #expect(SaveSpotReveal.result(save: save, loaded: true, waited: 0, readyFor: 10) == .map)
  #expect(SaveSpotReveal.lookup(save) == .wait)
}

@Test func spotRevealShowsACitylessPlaceOfAMultiCitySaveWithoutGuessingItsCity() throws {
  let save = try readySave(["A", "B"], #"{"name":"Somewhere","lat":1,"lng":1},{"name":"Elsewhere","lat":2,"lng":2}"#)
  let reveal = SaveSpotReveal.result(save: save, loaded: true, waited: 0, readyFor: 0)
  #expect(reveal == .spots(["A", "B"], [], unplaced: save.placePins ?? []))
  #expect((save.placePins ?? []).allSatisfy { SaveSpotReveal.city(of: $0, in: ["A", "B"]) == nil })
  #expect(SaveSpotReveal.lookup(save) == .open)
}

@Test func spotRevealShowsAnExactRepeatOnceAndKeepsNearbyNamesakes() throws {
  let save = try readySave(["A", "B"], """
    {"name":"Cafe","city":"A","lat":1,"lng":1},{"name":"cafe ","city":"A","lat":1,"lng":1},
    {"name":"Cafe","city":"A","lat":1,"lng":1.001},{"name":"Cafe","city":"B","lat":1,"lng":1},
    {"name":"Kiosk","lat":5,"lng":5},{"name":"Kiosk","lat":5,"lng":5},{"name":"Kiosk","lat":5,"lng":5,"appleId":"k"}
    """)
  guard case let .spots(cities, pins, unplaced) = SaveSpotReveal.result(save: save, loaded: true, waited: 0, readyFor: 0) else {
    Issue.record("Missing spots"); return
  }
  #expect(cities == ["A", "B"])
  #expect(pins.map { [$0.name, $0.city ?? "", "\($0.lng ?? 0)"] } == [["Cafe", "A", "1.0"], ["cafe ", "A", "1.0"], ["Cafe", "A", "1.001"], ["Cafe", "B", "1.0"]])
  #expect(unplaced.map { $0.appleId ?? "" } == ["", "k"])
}

@Test func aRemovedRevealCardStaysGoneOnceTheSaveRefreshes() throws {
  let save = try readySave(["A"], """
    {"name":"Cafe","city":"A","lat":1,"lng":1},{"name":"Cafe","city":"A","lat":1,"lng":1},{"name":"cafe ","city":"A","lat":1,"lng":1},
    {"name":"Bar","city":"A","lat":1,"lng":2,"appleId":"b"},{"name":"Bar","city":"a","lat":1,"lng":2,"appleId":"b"}
    """)
  guard case let .spots(_, shown, _) = SaveSpotReveal.result(save: save, loaded: true, waited: 0, readyFor: 0) else {
    Issue.record("Missing spots"); return
  }
  #expect(shown.map(\.name) == ["Cafe", "cafe ", "Bar"])
  for card in shown {
    let kept = SpotRemoval.kept(save.placePins ?? [], removing: [SpotRemoval.stage(card, among: shown)])
    let pins = try String(decoding: JSONEncoder().encode(kept), as: UTF8.self).dropFirst().dropLast()
    guard case let .spots(_, refreshed, _) = SaveSpotReveal.result(save: try readySave(["A"], String(pins)), loaded: true, waited: 0, readyFor: 0) else {
      Issue.record("Missing spots after removing \(card.name)"); continue
    }
    #expect(refreshed == shown.filter { $0 != card }, "removing \(card.name)")
  }
}

@Test func spotRevealGivesTheSameAnswerWhenReopened() throws {
  let save = try readySave(["A", "B", "C"], """
    {"name":"One","city":"C","lat":3,"lng":1},{"name":"Two","city":"A","lat":1,"lng":1},
    {"name":"Three","city":"B","lat":2,"lng":1},{"name":"Four","city":"A","lat":1,"lng":2}
    """)
  let first = SaveSpotReveal.result(save: save, loaded: true, waited: 0, readyFor: 0)
  for _ in 0..<20 { #expect(SaveSpotReveal.result(save: save, loaded: true, waited: 30, readyFor: 30) == first) }
  #expect(first == .spots(["A", "C", "B"], [1, 3, 0, 2].map { (save.placePins ?? [])[$0] }, unplaced: []))
  #expect(SaveSpotReveal.lookup(save) == .open)
}

@Test func aSharedSaveOpensWhileReadingOrWithSpotsAndWaitsForPinsStillComing() throws {
  func save(_ json: String) throws -> LibrarySave {
    try JSONDecoder().decode(LibrarySave.self, from: Data(#"{"_id":"a","_creationTime":1,"# .utf8 + Data(json.utf8)))
  }
  #expect(SaveSpotReveal.lookup(try save(#""status":"processing"}"#)) == .open)
  #expect(SaveSpotReveal.lookup(try save(#""status":"ready","cities":["B"],"placePins":[{"name":"First","city":"B","lat":1,"lng":1}]}"#)) == .open)
  #expect(SaveSpotReveal.lookup(try save(#""status":"ready","cities":["B"]}"#)) == .wait)
  #expect(SaveSpotReveal.lookup(try save(#""status":"ready"}"#)) == .skip)
  #expect(SaveSpotReveal.lookup(try save(#""status":"failed"}"#)) == .skip)
  #expect(SaveSpotReveal.lookup(nil) == .skip)
}

@Test func severalSharesOpenTheNewestAndQueueTheRestBehindTheBanner() throws {
  let newest = try #require(AppLink("/spots/c?source=share"))
  let pending = SaveSpotReveal.merge(try #require(AppLink("/spots/a?source=share")),
    into: SaveSpotReveal.merge(try #require(AppLink("/spots/b?source=share")), into: newest))
  let landed = SaveSpotReveal.arrive(pending, over: [], returnedTo: [], parked: [])
  let open = try #require(landed.open)
  #expect(open == newest)
  #expect(landed.parked.map(\.path) == [["spots", "b"], ["spots", "a"]])
  let queries = landed.parked.flatMap(\.query)
  #expect(queries.isEmpty)

  let later = SaveSpotReveal.arrive(try #require(AppLink("/spots/d?source=share")), over: [open], returnedTo: [], parked: landed.parked)
  #expect(later.open == nil)
  #expect(later.parked.map(\.path) == [["spots", "b"], ["spots", "a"], ["spots", "d"]])
  let repeated = SaveSpotReveal.arrive(pending, over: [open], returnedTo: [], parked: later.parked)
  #expect(repeated.open == nil && repeated.parked == later.parked)

  let elsewhere = try #require(AppLink("/item/x"))
  let away = SaveSpotReveal.arrive(pending, over: [elsewhere], returnedTo: [], parked: [])
  #expect(away.open == nil)
  #expect(away.parked.map(\.path) == [["spots", "c"], ["spots", "b"], ["spots", "a"]])

  #expect(SaveSpotReveal.merge(elsewhere, into: newest) == elsewhere)
  #expect(SaveSpotReveal.merge(newest, into: elsewhere) == newest)
  #expect(SaveSpotReveal.merge(newest, into: nil) == newest)
}

private func encode(_ pins: [EditablePlace]) throws -> String {
  String(String(decoding: try JSONEncoder().encode(pins), as: UTF8.self).dropFirst().dropLast())
}

@Test func revealCardsKeepOneIdentityPerCard() throws {
  let save = try readySave(["A", "B"], """
    {"name":"Cafe","city":"A","lat":1,"lng":1},{"name":"Cafe","city":"a ","lat":1,"lng":1},
    {"name":"Cafe","city":"A","lat":1,"lng":1.001},{"name":"Cafe","city":"B","lat":1,"lng":1},
    {"name":"Cafe","lat":1,"lng":1},{"name":"Kiosk","lat":5,"lng":5},{"name":"Kiosk","lat":5,"lng":5,"appleId":"k"}
    """)
  guard case let .spots(cities, pins, unplaced) = SaveSpotReveal.result(save: save, loaded: true, waited: 0, readyFor: 0) else {
    Issue.record("Missing spots"); return
  }
  let cards = pins + unplaced
  #expect(Set(cards.map { SaveSpotReveal.cardID($0) }).count == cards.count)
  let tapped = try #require(pins.first { $0.city == "B" })
  let picked = try #require(cards.first { SaveSpotReveal.cardID($0) == SaveSpotReveal.cardID(tapped) })
  #expect(SaveSpotReveal.city(of: picked, in: cities) == "B")
}

@Test func removingOneCitysCardKeepsTheSamePointNamesakeInAnotherCity() throws {
  let save = try readySave(["A", "B"], """
    {"name":"Cafe","city":"A","lat":1,"lng":1},{"name":"Cafe","city":"a ","lat":1,"lng":1},
    {"name":"Cafe","city":"B","lat":1,"lng":1},{"name":"Cafe","city":"B","lat":1,"lng":1},{"name":"Cafe","lat":1,"lng":1}
    """)
  guard case let .spots(_, shown, unplaced) = SaveSpotReveal.result(save: save, loaded: true, waited: 0, readyFor: 0) else {
    Issue.record("Missing spots"); return
  }
  #expect(shown.map { $0.city ?? "" } == ["A", "B"])
  for card in shown {
    let staged = SpotRemoval.stage(card, among: shown)
    #expect(shown.filter { !SpotRemoval.samePin($0, staged) } == shown.filter { $0 != card }, "display after removing \(card.city ?? "")")
    let kept = SpotRemoval.kept(save.placePins ?? [], removing: [staged])
    guard case let .spots(_, refreshed, left) = SaveSpotReveal.result(save: try readySave(["A", "B"], try encode(kept)), loaded: true, waited: 0, readyFor: 0) else {
      Issue.record("Missing spots after removing \(card.city ?? "")"); continue
    }
    #expect(refreshed == shown.filter { $0 != card }, "persisted after removing \(card.city ?? "")")
    #expect(left == unplaced, "unplaced twin after removing \(card.city ?? "")")
  }
}

private func singleCityScreenMatchesServer(_ city: String, _ raw: String, shows expected: [String]) throws {
  let save = try readySave([city], raw)
  let pins = save.placePins ?? []
  let filled = pins.map { EditablePlace(name: $0.name, city: $0.city ?? city, lat: $0.lat, lng: $0.lng, appleId: $0.appleId, category: $0.category) }
  guard case let .spots(_, shown, _) = SaveSpotReveal.result(save: save, loaded: true, waited: 0, readyFor: 0) else {
    Issue.record("Missing spots"); return
  }
  #expect(shown.map { "\($0.name)/\($0.city ?? "-")" } == expected)
  for card in shown {
    let staged = SpotRemoval.stage(card, among: shown)
    let screen = shown.filter { !SpotRemoval.samePin($0, staged) }
    let kept = SpotRemoval.kept(filled, removing: [staged])
    let survivors = pins.indices.filter { kept.contains(filled[$0]) }.map { pins[$0] }
    var refreshed: [EditablePlace] = []
    if case let .spots(_, after, _) = SaveSpotReveal.result(save: try readySave([city], try encode(survivors)), loaded: true, waited: 0, readyFor: 0) { refreshed = after }
    #expect(screen.map(SaveSpotReveal.cardID).sorted { $0.lexicographicallyPrecedes($1) }
      == refreshed.map(SaveSpotReveal.cardID).sorted { $0.lexicographicallyPrecedes($1) }, "removing \(card.name)/\(card.city ?? "-")")
  }
}

@Test func aSingleCitySaveShowsWhatTheServerKeepsAfterARemoval() throws {
  try singleCityScreenMatchesServer("A", #"{"name":"Cafe","city":"A","lat":1,"lng":1},{"name":"Cafe","lat":1,"lng":1},{"name":"Bar","city":"A","lat":1,"lng":2}"#, shows: ["Cafe/A", "Bar/A"])
  try singleCityScreenMatchesServer("A", #"{"name":"Cafe","lat":1,"lng":1},{"name":"Cafe","city":"a ","lat":1,"lng":1},{"name":"Bar","city":"A","lat":1,"lng":2}"#, shows: ["Cafe/A", "Bar/A"])
  try singleCityScreenMatchesServer("Lisbon", #"{"name":"Cafe","city":"Sintra","lat":1,"lng":1},{"name":"Cafe","lat":1,"lng":1},{"name":"Bar","lat":1,"lng":2}"#, shows: ["Cafe/Lisbon", "Bar/Lisbon", "Cafe/Sintra"])
  let save = try readySave(["Lisbon"], #"{"name":"Cafe","city":"Sintra","lat":1,"lng":1},{"name":"Cafe","lat":1,"lng":1}"#)
  guard case let .spots(cities, shown, _) = SaveSpotReveal.result(save: save, loaded: true, waited: 0, readyFor: 0) else {
    Issue.record("Missing spots"); return
  }
  #expect(cities == ["Sintra", "Lisbon"])
  #expect(shown.map { SaveSpotReveal.city(of: $0, in: cities) } == ["Sintra", "Lisbon"])
  let cityless = try #require(shown.first { $0.city == "Lisbon" })
  let staged = SpotRemoval.stage(cityless, among: shown)
  #expect(shown.filter { !SpotRemoval.samePin($0, staged) }.map(\.city) == ["Sintra"])
  let listed = (save.placePins ?? []).map { EditablePlace(name: $0.name, city: $0.city ?? "Lisbon", lat: $0.lat, lng: $0.lng, appleId: nil, category: nil) }
  #expect(SpotRemoval.kept(listed, removing: [staged]).map(\.city) == ["Sintra"])
}

private func listed(_ save: LibrarySave, names: [String]) -> [EditablePlace] {
  let pins = save.placePins ?? []
  let pinned = Set(pins.map { $0.name.lowercased() })
  return pins + names.filter { !pinned.contains($0.lowercased()) }
    .map { EditablePlace(name: $0, city: save.cities?.first, lat: nil, lng: nil, appleId: nil, category: nil) }
}

private let miamiNames = ["Shelborne Hotel", "Carbone Vino", "Bouchon", "Claudie", "Casa Donna", "Four Seasons Surfside",
  "Venetian Causeway", "Vizcaya Museum & Gardens", "AnclaMiami", "Carbone", "Sunny's", "Venetian bridge", "O'Shamm",
  "Kibis Cane", "Joria Beach", "Bodhi", "Viscaya Museum"]

private let miamiPins = ["Shelborne Hotel", "Carbone Vino", "Bouchon", "Claudie", "Casa Donna", "Four Seasons Surfside",
  "Venetian Causeway", "Vizcaya Museum & Gardens", "AnclaMiami", "Carbone", "Sunny's", "Viscaya Museum"]
  .enumerated().map { index, name in
    let id = name.hasPrefix("Vi") && name.contains("Museum") ? "vizcaya" : "p\(index)"
    let lng = id == "vizcaya" ? -80.21 : -80.1 - Double(index) / 100
    return #"{"name":"\#(name)","city":"Miami","lat":25.7,"lng":\#(lng),"appleId":"\#(id)"}"#
  }.joined(separator: ",")

@Test func aReelsSpotsCountOnceAcrossTheReviewAndTheMap() throws {
  let save = try readySave(["Miami"], miamiPins)
  guard case let .spots(_, pins, unplaced) = SaveSpotReveal.result(save: save, loaded: true, waited: 0, readyFor: 0) else {
    Issue.record("Missing spots"); return
  }
  #expect(unplaced.isEmpty)
  #expect(pins.count == 11)
  #expect(Set(pins.compactMap(\.appleId)).count == pins.count)
  #expect(pins.filter { $0.appleId == "vizcaya" }.map(\.name) == ["Vizcaya Museum & Gardens"])
  #expect(SaveSpotReveal.unmapped(listed(save, names: miamiNames)) == ["Venetian bridge", "O'Shamm", "Kibis Cane", "Joria Beach", "Bodhi"])
  let staged = SpotRemoval.stage(try #require(pins.first { $0.appleId == "vizcaya" }), among: pins)
  #expect(SpotRemoval.kept(save.placePins ?? [], removing: [staged]).allSatisfy { $0.appleId != "vizcaya" })
}

@Test func aPlaceNamedTwoWaysIsNotUnmapped() throws {
  let save = try readySave(["Miami"], #"{"name":"AnclaMiami","city":"Miami","lat":1,"lng":1}"#)
  let names = ["AnclaMiami", "Ancla Miami", "Café Lúa", "cafe lua", "🌮", "🍣"]
  #expect(SaveSpotReveal.unmapped(listed(save, names: names)) == ["Café Lúa", "🌮", "🍣"])
}

@Test func aSaveWhosePlacesNeverGotPinsStillOpensTheReview() throws {
  let save = try readySave(["Miami"], "")
  let unmapped = SaveSpotReveal.unmapped(listed(save, names: ["Bodhi", "Joria Beach"]))
  #expect(SaveSpotReveal.result(save: save, loaded: true, waited: 0, readyFor: 5, unmapped: unmapped) == .finding)
  #expect(SaveSpotReveal.result(save: save, loaded: true, waited: 0, readyFor: 10, unmapped: unmapped)
    == .spots(["Miami"], [], unplaced: []))
  #expect(SaveSpotReveal.lookup(save, unmapped: unmapped) == .open)
  #expect(SaveSpotReveal.result(save: save, loaded: true, waited: 0, readyFor: 10) == .map)
  #expect(SaveSpotReveal.lookup(save) == .wait)
}

@Test func onePlaceSavedUnderTwoNamesInAMultiCitySaveIsOneCard() throws {
  let save = try readySave(["Miami", "Miami Beach"], #"{"name":"Joe's Stone Crab","appleId":"I-JOE","lat":25.76,"lng":-80.13},{"name":"Joe's Stone Crab Miami Beach","appleId":"I-JOE","city":"Miami Beach","lat":25.76,"lng":-80.13}"#)
  guard case let .spots(_, pins, unplaced) = SaveSpotReveal.result(save: save, loaded: true, waited: 0, readyFor: 0) else {
    Issue.record("expected spots")
    return
  }
  #expect(pins.map(\.name) == ["Joe's Stone Crab Miami Beach"])
  #expect(unplaced.isEmpty)
}

@Test func aPinPlacedInAnotherCityBeatsItsCitylessTwinInASingleCitySave() throws {
  let save = try readySave(["Lisbon"], #"{"name":"Palacio","appleId":"I-PENA","lat":38.78,"lng":-9.39},{"name":"Palacio da Pena","appleId":"I-PENA","city":"Sintra","lat":38.78,"lng":-9.39}"#)
  guard case let .spots(_, pins, _) = SaveSpotReveal.result(save: save, loaded: true, waited: 0, readyFor: 0) else {
    Issue.record("expected spots")
    return
  }
  #expect(pins.map(\.city) == ["Sintra"])
  let named = try readySave(["Lisbon"], #"{"name":"Palacio","appleId":"I-PENA","lat":38.78,"lng":-9.39},{"name":"Palacio","appleId":"I-PENA","city":"Lisbon","lat":38.78,"lng":-9.39},{"name":"Palacio da Pena","appleId":"I-PENA","city":"Sintra","lat":38.78,"lng":-9.39}"#)
  guard case let .spots(_, first, _) = SaveSpotReveal.result(save: named, loaded: true, waited: 0, readyFor: 0) else {
    Issue.record("expected spots")
    return
  }
  #expect(first.map(\.city) == ["Lisbon"])
}

@Test func theEditorMarksEveryUnpinnedRowButNotOneNamedLikeAPin() throws {
  let save = try readySave(["Miami"], #"{"name":"AnclaMiami","city":"Miami","lat":1,"lng":1}"#)
  let places = listed(save, names: ["Ancla Miami", "Café Lúa", "cafe lua"])
  #expect(SaveSpotReveal.unmappedRows(places) == [false, false, true, true])
}

@Test func theShareSheetAndTheReviewCountOneSaveTheSameWay() throws {
  let names = ["Garden", "12 Rue de Rivoli", "ガスト", "カスト", "שָׁלוֹם", "Ancla Miami", "Vizcaya Museum", "Bodhi"]
  let pins = #"{"name":"Garden","city":"Paris","lat":48.86,"lng":2.33,"appleId":"I-G"},{"name":"12 Rue de Rivoli","city":"Paris","lat":48.85,"lng":2.36,"appleId":"I-R"},{"name":"AnclaMiami","city":"Paris","lat":48.87,"lng":2.3,"appleId":"I-A"},{"name":"Vizcaya Museum & Gardens","city":"Paris","lat":48.8,"lng":2.2,"appleId":"I-V"},{"name":"Vizcaya Museum","city":"Paris","lat":48.8,"lng":2.2,"appleId":"I-V"}"#
  let quoted = names.map { "\"\($0)\"" }.joined(separator: ",")
  let share = try JSONDecoder().decode(ShareResult.self, from: Data(#"{"status":"ready","places":[\#(quoted)],"cities":["Paris"],"placePins":[\#(pins)]}"#.utf8))
  let save = try readySave(["Paris"], pins)
  guard case let .spots(_, shown, unplaced) = SaveSpotReveal.result(save: save, loaded: true, waited: 0, readyFor: 0) else {
    Issue.record("expected spots")
    return
  }
  let unmapped = SaveSpotReveal.unmapped(listed(save, names: names))
  #expect(shown.count + unplaced.count == share.mappedCount)
  #expect(unmapped.count == share.unmappedCount)
  #expect(shown.count + unplaced.count + unmapped.count == share.spots.count)
  #expect(unmapped == ["ガスト", "カスト", "שָׁלוֹם", "Bodhi"])
}

@Test func theReviewWaitsForTheNameListThenFallsBackWhenItFails() throws {
  let empty = try readySave(["Miami"], "")
  #expect(SaveSpotReveal.reveal(save: empty, loaded: true, waited: 5, readyFor: 12, names: .loading, latched: nil) == .finding)
  #expect(SaveSpotReveal.reveal(save: empty, loaded: true, waited: 26, readyFor: 12, names: .loading, latched: nil) == .map)
  #expect(SaveSpotReveal.reveal(save: empty, loaded: true, waited: 5, readyFor: 12, names: .loaded([]), latched: nil) == .map)
  #expect(SaveSpotReveal.reveal(save: empty, loaded: true, waited: 5, readyFor: 12, names: .failed([]), latched: nil)
    == .spots(["Miami"], [], unplaced: []))
  #expect(SaveSpotReveal.reveal(save: empty, loaded: true, waited: 5, readyFor: 12, names: .loaded([]), latched: ["Miami"])
    == .spots(["Miami"], [], unplaced: []))
  let pinned = try readySave(["Miami"], #"{"name":"Bodhi","city":"Miami","lat":25.7,"lng":-80.2}"#)
  #expect(SaveSpotReveal.reveal(save: pinned, loaded: true, waited: 5, readyFor: 0, names: .loading, latched: nil) == .finding)
  #expect(SaveSpotReveal.reveal(save: pinned, loaded: true, waited: 26, readyFor: 0, names: .loading, latched: nil) != .finding)
  let names = listed(empty, names: ["Bodhi"])
  #expect(SaveSpotReveal.reveal(save: empty, loaded: true, waited: 5, readyFor: 12, names: .loaded(names), latched: nil)
    == .spots(["Miami"], [], unplaced: []))
  let processing = try JSONDecoder().decode(LibrarySave.self, from: Data(#"{"_id":"a","_creationTime":1,"status":"processing","cities":["Miami"]}"#.utf8))
  #expect(SaveSpotReveal.reveal(save: processing, loaded: true, waited: 26, readyFor: 0, names: .failed([]), latched: nil) == .map)
}

@Test func landingOnASaveByItselfIsNotAnOpenButAReminderTapIs() throws {
  func source(_ link: AppLink) -> String? { link.query.first { $0.name == "from" }?.value }
  let landing = SaveSpotReveal.landing(on: "save-1", after: SaveSpotReveal.afterPaste("save-1"))
  let reminder = try #require(AppLink("/item/save-1"))
  #expect(landing.path == reminder.path && landing != reminder)
  #expect(!SaveSpotReveal.openedByPerson(from: source(landing)))
  #expect(SaveSpotReveal.openedByPerson(from: source(reminder)))
  #expect(SaveSpotReveal.openedByPerson(from: "home"))
  #expect(ItemAnalytics.source(source(landing)) == ItemAnalytics.source(source(reminder)))
}

@Test func openingAWaitingShareFromItsBannerIsAnOpen() throws {
  let shared = try #require(AppLink("/spots/save-1?source=share"))
  let elsewhere = try #require(AppLink("/item/x"))
  let banner = try #require(SaveSpotReveal.arrive(shared, over: [elsewhere], returnedTo: [], parked: []).parked.first)
  let landing = SaveSpotReveal.landing(on: "save-1", after: banner)
  #expect(landing.path == ["item", "save-1"])
  #expect(SaveSpotReveal.openedByPerson(from: landing.query.first { $0.name == "from" }?.value))
}

@Test func unmappedPlaceExplanationsUseTheMatchingPlaceAndKnownReasons() throws {
  let data = Data(#"""
    {"version":"1","ready":true,"places":[],"unplaced":[
      {"name":"A","reason":"notFound"},{"name":"B","reason":"farAway"},
      {"name":"C","reason":"noAnswer"},{"name":"D","reason":"noLookup"},
      {"name":"E","reason":"future"}]}
    """#.utf8)
  let result = try JSONDecoder().decode(SavePlaces.self, from: data)
  #expect(["A", "B", "C", "D", "E", "F"].map { result.explanation(for: $0) } ==
    ["spots.noMatch", "spots.tooFar", "spots.mapsUnavailable", "spots.lookupSkipped", "spots.notOnMap", "spots.notOnMap"])
  #expect(result.explanation(for: "a") == "spots.noMatch")
  let legacy = try JSONDecoder().decode(SavePlaces.self, from: Data(#"{"version":"1","ready":true,"places":[]}"#.utf8))
  #expect(legacy.explanation(for: "A") == "spots.notOnMap")
}
