import Foundation
import Testing
@testable import ShelvrKit

private func pin(_ name: String, _ lat: Double, _ lng: Double, apple: String? = nil) -> EditablePlace {
  EditablePlace(name: name, city: nil, lat: lat, lng: lng, appleId: apple, category: nil)
}

private func saved(_ item: String, _ name: String, _ lat: Double, _ lng: Double, apple: String? = nil, city: String? = nil) -> MapPlace {
  MapPlace(source: .saved(itemID: item), name: name, lat: lat, lng: lng, appleId: apple, city: city,
    category: nil, cuisine: nil, kinds: [])
}

@Test func mapFocusNeedsCoordinates() {
  #expect(MapFocus(itemID: "mine", pin: EditablePlace(name: "Bar", city: nil, lat: 1, lng: nil, appleId: nil, category: nil)) == nil)
}

@Test func mapFocusSelectsThisSavesOwnPin() throws {
  let focus = try #require(MapFocus(itemID: "mine", pin: pin("Bar Uno", 1, 1)))
  let own = saved("mine", "Bar Uno", 1, 1)
  #expect(focus.target(in: [saved("other", "Bar Uno", 1, 1.001), own]) == .pin(label: own.id, sheet: focus.place))
  #expect(focus.target(in: [own, own]) == .pin(label: own.id, sheet: focus.place))
}

@Test func mapFocusOpensTheSamePlaceFromThisSaveWhenAnotherSaveKeptThePin() throws {
  let focus = try #require(MapFocus(itemID: "mine", pin: pin("Bar Uno", 1, 1, apple: "x")))
  let kept = saved("newer", "Bar Uno (Centro)", 1, 1.002, apple: "x", city: "A")
  guard case let .pin(label, sheet) = focus.target(in: [kept]) else { Issue.record("Expected the pin"); return }
  #expect(label == kept.id)
  #expect(sheet.source == .saved(itemID: "mine"))
  #expect(sheet.city == nil)
  #expect(sheet.lat == 1 && sheet.lng == 1)
}

@Test func mapFocusNeverPicksANearbyNamesakeFromAnotherSave() throws {
  let plain = try #require(MapFocus(itemID: "mine", pin: pin("Cafe", 1, 1)))
  #expect(plain.target(in: [saved("other", "Cafe", 1, 1.0005)]) == .area(plain.place))
  #expect(plain.target(in: [saved("other", "Cafe", 1, 1)]) == .area(plain.place))
  let apple = try #require(MapFocus(itemID: "mine", pin: pin("Cafe", 1, 1, apple: "x")))
  #expect(apple.target(in: [saved("other", "Cafe", 1, 1, apple: "y")]) == .area(apple.place))
}

@Test func mapFocusFramesTheSpotWhenTheMatchIsMissingOrAmbiguous() throws {
  let focus = try #require(MapFocus(itemID: "mine", pin: pin("Cafe", 1, 1)))
  #expect(focus.target(in: []) == .area(focus.place))
  #expect(focus.target(in: [saved("mine", "Cafe", 1, 1, apple: "x"), saved("mine", "Cafe", 1, 1, apple: "y")]) == .area(focus.place))
  let apple = try #require(MapFocus(itemID: "mine", pin: pin("Cafe", 1, 1, apple: "x")))
  let discover = MapPlace(source: .discover(placeID: "p", features: []), name: "Cafe", lat: 1, lng: 1, appleId: "x",
    city: nil, category: nil, cuisine: nil, kinds: [])
  #expect(apple.target(in: [discover]) == .area(apple.place))
}

private func kinded(_ item: String, _ name: String, _ lat: Double, _ kinds: [PlaceKind]) -> MapPlace {
  MapPlace(source: .saved(itemID: item), name: name, lat: lat, lng: 1, appleId: nil, city: nil,
    category: nil, cuisine: nil, kinds: kinds)
}

@Test func anActiveFilterHidesTheFocusedPinUntilItIsLifted() throws {
  let target = kinded("mine", "Night Bar", 1, [.drinks])
  let other = kinded("other", "Morning Cafe", 2, [.coffee])
  let visits = try JSONDecoder().decode([MapVisit].self, from: Data(#"[{"key":"morningcafe"}]"#.utf8))
  func shown(_ filters: MapFilters) -> Bool {
    MapScene(saved: [target, other], discover: [], visits: visits, filters: filters).visible.contains { $0.id == target.id }
  }
  for filters in [MapFilters(kinds: [.coffee]), MapFilters(search: "cafe"), MapFilters(went: .went)] {
    #expect(!shown(filters))
    let lifted = filters.showing(target.id, saved: [target, other], visits: visits)
    #expect(shown(lifted))
  }
  #expect(MapFilters(kinds: [.coffee], search: "night").showing(target.id, saved: [target, other], visits: visits)
    == MapFilters(search: "night"))
  #expect(MapFilters(kinds: [.drinks], search: "cafe").showing(target.id, saved: [target, other], visits: visits)
    == MapFilters(kinds: [.drinks]))
  #expect(MapFilters(went: .want, kinds: [.drinks], search: "bar").showing(target.id, saved: [target, other], visits: visits)
    == MapFilters(went: .want, kinds: [.drinks], search: "bar"))
  #expect(MapFilters(kinds: [.coffee]).showing("missing", saved: [target, other], visits: visits) == MapFilters(kinds: [.coffee]))
  for filters in [MapFilters(went: .went, kinds: [.coffee], search: "cafe"), MapFilters(kinds: [.coffee], search: "cafe")] {
    let lifted = filters.showing(target.id, saved: [target, other], visits: visits)
    #expect(lifted == MapFilters())
    #expect(shown(lifted))
  }
}
