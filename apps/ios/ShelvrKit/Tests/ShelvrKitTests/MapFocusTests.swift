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

private func kinded(_ item: String, _ name: String, _ lat: Double, _ kinds: [PlaceKind], apple: String? = nil) -> MapPlace {
  MapPlace(source: .saved(itemID: item), name: name, lat: lat, lng: 1, appleId: apple, city: nil,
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

@Test func eachMapScopeShowsOnlyItsOwnPlaces() throws {
  let first = saved("first", "Bar Uno", 1, 1)
  let second = saved("first", "Cafe Dos", 1.01, 1)
  let other = saved("other", "Deli", 2, 2)
  let shared = MapPlace(source: .discover(placeID: "p", features: []), name: "Park", lat: 3, lng: 3, appleId: nil,
    city: nil, category: nil, cuisine: nil, kinds: [])
  let twin = MapPlace(source: .discover(placeID: "q", features: []), name: "Deli", lat: 2, lng: 2, appleId: nil,
    city: nil, category: nil, cuisine: nil, kinds: [])
  func ids(_ scope: MapScope) -> Set<String> {
    Set(MapScene(saved: [first, second, other], discover: [shared, twin], visits: [], filters: .init(scope: scope)).visible.map(\.id))
  }
  #expect(ids(.all) == [first.id, second.id, other.id, shared.id])
  #expect(ids(.mine) == [first.id, second.id, other.id])
  #expect(ids(.discover) == [shared.id])
  #expect(ids(.save("first")) == [first.id, second.id])

  let thisSave = MapScene(saved: [first, second, other], discover: [shared], visits: [], filters: .init(scope: .save("first")))
  #expect(Set(try #require(thisSave.opening).map(\.id)) == [first.id, second.id])
  #expect(!thisSave.showsDiscover)
  #expect(MapScene(saved: [first], discover: [shared], visits: [], filters: .init(scope: .discover)).showsDiscover)
}

@Test func aScopeWithNoSavesLeftFallsBackToEverything() {
  let other = saved("other", "Deli", 2, 2)
  let scene = MapScene(saved: [other], discover: [], visits: [], filters: .init(scope: .save("deleted")))
  #expect(scene.filters.scope == .all)
  #expect(scene.visible.map(\.id) == [other.id])
  let park = MapPlace(source: .discover(placeID: "p", features: []), name: "Park", lat: 3, lng: 3, appleId: nil,
    city: nil, category: nil, cuisine: nil, kinds: [])
  let noneLeft = MapScene(saved: [], discover: [park], visits: [], filters: .init(scope: .mine))
  #expect(noneLeft.filters.scope == .all)
  #expect(noneLeft.visible.map(\.id) == [park.id])
  let loading = MapScene(saved: nil, discover: [], visits: [], filters: .init(scope: .save("first")))
  #expect(loading.filters.scope == .save("first"))
}

@Test func showingAnotherSavesPinLiftsTheScope() throws {
  let first = saved("first", "Bar Uno", 1, 1)
  let other = saved("other", "Deli", 2, 2)
  let scoped = MapFilters(scope: .save("first"))
  #expect(scoped.showing(first.id, saved: [first, other], visits: []).scope == .save("first"))
  #expect(scoped.showing(other.id, saved: [first, other], visits: []).scope == .all)
  #expect(MapFilters(scope: .discover).showing(other.id, saved: [first, other], visits: []).scope == .all)
  let overview = try #require(MapFocus(itemID: "first", overview: [pin("Bar Uno", 1, 1)]))
  #expect(overview.overviewItemID == "first")
  #expect(try #require(MapFocus(itemID: "first", pin: pin("Bar Uno", 1, 1))).overviewItemID == nil)
}

@Test func aReviewedSaveKeepsAPinANewerSaveRepresents() {
  let bar = saved("old", "Bar Uno", 1, 1)
  let cafe = saved("new", "Cafe", 1.01, 1, apple: "x")
  let shown = [bar, cafe]
  let focus = MapFocus(itemID: "old", overview: [pin("Bar Uno", 1, 1), pin("Cafe", 1.01, 1, apple: "x")])
  guard case let .overview(labels, _)? = focus?.target(in: shown) else { Issue.record("no overview"); return }
  #expect(Set(labels) == [bar.id, cafe.id])
  let lifted = MapFilters().showing(labels, in: .save("old"), saved: shown, visits: [])
  #expect(lifted.scope == .all)
  #expect(Set(MapScene(saved: shown, discover: [], visits: [], filters: lifted).visible.map(\.id)) == [bar.id, cafe.id])
  #expect(MapFilters().showing([bar.id], in: .save("old"), saved: shown, visits: []).scope == .save("old"))
}

@Test func discoverSearchLeavesOutACatalogTwinOfASave() {
  let mine = saved("first", "Cafe Uno", 1, 1, apple: "x")
  let twin = MapPlace(source: .discover(placeID: "p", features: []), name: "Cafe Uno", lat: 1, lng: 1, appleId: "x",
    city: nil, category: nil, cuisine: nil, kinds: [])
  let other = MapPlace(source: .discover(placeID: "q", features: []), name: "Cafe Dos", lat: 1.01, lng: 1, appleId: "y",
    city: nil, category: nil, cuisine: nil, kinds: [])
  let scene = MapScene(saved: [mine], discover: [], visits: [], filters: .init(search: "cafe", scope: .discover),
    catalog: [twin, other])
  #expect(scene.visible.map(\.id) == [other.id])
}

@Test func suggestionsIgnoreTheVisitFilterAndKeepItForLater() throws {
  let bar = saved("first", "Bar Uno", 1, 1)
  let json = #"{"key":"\#(PlaceIdentity.key("Bar Uno"))","spots":[{"lat":1,"lng":1}]}"#
  let visit = try JSONDecoder().decode(MapVisit.self, from: Data(json.utf8))
  let went = MapFilters(went: .went, scope: .all)
  #expect(went.effective(saved: [bar], visits: [visit]).went == .went)
  #expect(went.scoped(.discover).effective(saved: [bar], visits: [visit]).went == .all)
  #expect(went.scoped(.discover).scoped(.all).effective(saved: [bar], visits: [visit]).went == .went)
  #expect(went.scoped(.mine) == MapFilters(went: .went, scope: .mine))
}

@Test func doneShowsAllPlacesWhenANewerSaveHoldsAReviewedPlace() throws {
  let bar = saved("old", "Bar Uno", 1, 1)
  let cafe = saved("new", "Cafe", 1.001, 1)
  let shown = [bar, cafe]
  let focus = try #require(MapFocus(itemID: "old", overview: [pin("Bar Uno", 1, 1), pin("Cafe", 1.0011, 1)]))
  #expect(!focus.target(in: shown).matchedEveryPlace)
  #expect(focus.scope(in: shown) == .all)
  #expect(try #require(MapFocus(itemID: "old", overview: [pin("Bar Uno", 1, 1)])).scope(in: shown) == .save("old"))
}

@Test func doneKeepsThisSaveForAPlaceWithNoRowElsewhere() throws {
  let first = saved("old", "Bar Uno", 1, 1)
  let branches = try #require(MapFocus(itemID: "old", overview: [pin("Bar Uno", 1, 1), pin("Bar Uno", 1.001, 1)]))
  #expect(!branches.target(in: [first]).matchedEveryPlace)
  #expect(branches.scope(in: [first]) == .save("old"))
  let pending = try #require(MapFocus(itemID: "old", overview: [pin("Bar Uno", 1, 1), pin("Cafe", 1.01, 1)]))
  #expect(pending.scope(in: [first, saved("new", "Deli", 1.01, 1)]) == .save("old"))
  let other = try #require(MapFocus(itemID: "old", overview: [pin("Bar Uno", 1, 1), pin("Cafe", 1.01, 1, apple: "x")]))
  #expect(other.scope(in: [first, saved("new", "Cafe", 1.01, 1, apple: "y")]) == .save("old"))
}

@Test func aResaveWaitsForItsOwnRowsBeforeChoosingTheScope() throws {
  let focus = try #require(MapFocus(itemID: "new", overview: [pin("Joe's Pizza", 1, 1, apple: "J")]))
  let stale = [saved("older", "Joe's Pizza", 1, 1, apple: "J")]
  #expect(focus.target(in: stale).matchedEveryPlace)
  #expect(focus.scope(in: stale) == .save("new"))
  let fresh = [saved("new", "Joe's Pizza", 1, 1, apple: "J")]
  #expect(MapFilters(scope: .save("new")).keepingScope(of: focus, saved: fresh).scope == .save("new"))
}

@Test func thisSaveShowsAllPlacesWhenANewerSaveTakesAReviewedPlaceLater() throws {
  let focus = try #require(MapFocus(itemID: "old", overview: [pin("Bar Uno", 1, 1), pin("Cafe", 1.01, 1, apple: "x")]))
  let scoped = MapFilters(went: .want, scope: .save("old"))
  let before = [saved("old", "Bar Uno", 1, 1), saved("old", "Cafe", 1.01, 1, apple: "x")]
  #expect(scoped.keepingScope(of: focus, saved: before) == scoped)
  let taken = [saved("old", "Bar Uno", 1, 1), saved("new", "Cafe", 1.01, 1, apple: "x")]
  #expect(scoped.keepingScope(of: focus, saved: taken) == MapFilters(went: .want, scope: .all))
  let merged = [saved("old", "Bar Uno", 1, 1), saved("new", "Cafe", 1.0101, 1)]
  #expect(scoped.keepingScope(of: focus, saved: merged).scope == .all)
  let removed = [saved("old", "Bar Uno", 1, 1)]
  #expect(scoped.keepingScope(of: focus, saved: removed) == scoped)
  #expect(MapFilters(scope: .mine).keepingScope(of: focus, saved: taken).scope == .mine)
}

@Test func aSaveWithNoPlacesLeftSearchesLikeAllPlaces() {
  let pin = MapPlace(source: .saved(itemID: "s1"), name: "Ball & Chain", lat: 25.765, lng: -80.219,
    appleId: nil, city: "Miami", category: nil, cuisine: nil, kinds: [])
  let gone = MapFilters(went: .all, scope: .save("s2"))
  #expect(gone.effective(saved: [pin], visits: []).scope == .all)
  #expect(gone.effective(saved: [pin], visits: []).showsDiscover)
  #expect(!MapFilters(went: .all, scope: .save("s1")).effective(saved: [pin], visits: []).showsDiscover)
}

@Test func suggestionsLeaveOutACatalogNamesakeOfASaveWithoutAppleIDs() {
  let mine = saved("first", "Cafe Uno", 1, 1)
  let twin = MapPlace(source: .discover(placeID: "p", features: []), name: "Cafe Uno", lat: 1, lng: 1, appleId: nil,
    city: nil, category: nil, cuisine: nil, kinds: [])
  let scene = MapScene(saved: [mine], discover: [], visits: [], filters: .init(search: "cafe", scope: .discover),
    catalog: [twin])
  #expect(scene.visible.isEmpty)
  let branch = MapPlace(source: .discover(placeID: "b", features: []), name: "Cafe Uno", lat: 1.001, lng: 1,
    appleId: "B", city: nil, category: nil, cuisine: nil, kinds: [])
  let known = MapScene(saved: [saved("first", "Cafe Uno", 1, 1, apple: "A")], discover: [], visits: [],
    filters: .init(search: "cafe", scope: .discover), catalog: [branch])
  #expect(known.visible.map(\.id) == [branch.id])
}

@Test func aVisitToOneBranchDoesNotMarkItsNamesakeInThisSave() throws {
  let a = saved("a", "Cafe Uno", 1, 1, apple: "A")
  let b = saved("b", "Cafe Uno", 1.001, 1, apple: "B")
  let json = #"{"key":"\#(PlaceIdentity.key("Cafe Uno"))","spots":[{"lat":1.001,"lng":1}]}"#
  let visit = try JSONDecoder().decode(MapVisit.self, from: Data(json.utf8))
  #expect(MapVisit.visitedIDs([visit], among: [a, b]) == [b.id])
  let scene = MapScene(saved: [a, b], discover: [], visits: [visit], filters: .init(scope: .save("a")))
  #expect(scene.visited.isEmpty)
}

@Test func revealingPinsKeepsExactlyTheFiltersThatShowTheirLabels() {
  let cafe = kinded("one", "Café", 1, [.coffee])
  let nearer = kinded("two", "Cafe", 1.001, [.food])
  let bar = kinded("one", "Bar", 2, [.coffee], apple: "shared")
  let alias = kinded("two", "Cafe Annex", 2, [.drinks], apple: "shared")
  let pins = [cafe, nearer, bar, alias]
  let visits = [MapVisit(key: "cafe", name: nil, spots: [.init(lat: 1.0011, lng: 1, appleId: nil)])]
  let selections = [[], ["missing"], [cafe.id], [nearer.id, "missing"], [cafe.id, nearer.id], [bar.id, alias.id]]
  let starts = [
    MapFilters(), MapFilters(scope: .discover), MapFilters(scope: .save("deleted")),
    MapFilters(went: .went, kinds: [.coffee], search: "cafe", scope: .save("one")),
    MapFilters(went: .want, kinds: [.food], search: "bar", scope: .mine),
  ]
  for marks in [[], visits] {
    func visible(_ filters: MapFilters) -> Set<String> {
      Set(MapScene(saved: pins, discover: [], visits: marks, filters: filters).visible.map(\.id))
    }
    for start in starts {
      let byVisit = visible(MapFilters(went: start.went))
      let byScope = visible(MapFilters(scope: start.scope))
      for labels in selections {
        let available = Set(labels).intersection(pins.map(\.id))
        let lifted = start.showing(labels, saved: pins, visits: marks)
        let byKind = visible(MapFilters(kinds: start.kinds, scope: lifted.scope))
        let bySearch = visible(MapFilters(kinds: lifted.kinds, search: start.search, scope: lifted.scope))
        #expect(available.isSubset(of: visible(lifted)))
        #expect(lifted.kinds == (available.isSubset(of: byKind) ? start.kinds : []))
        #expect(lifted.search == (available.isSubset(of: bySearch) ? start.search : ""))
        #expect(lifted.went == (available.isSubset(of: byVisit) ? start.went : .all))
        #expect(lifted.scope == (available.isSubset(of: byScope) ? start.scope : .all))
        for scope in [MapScope.save("one"), .save("deleted"), .all, .discover] {
          let scoped = lifted.scoped(scope)
          let expected = Set(labels).isSubset(of: visible(scoped)) ? scoped : lifted
          #expect(start.showing(labels, in: scope, saved: pins, visits: marks) == expected)
        }
      }
    }
  }
}

@Test func revealingOneVenueKeepsFiltersThatMatchTheSameRow() {
  let bar = kinded("first", "Bar", 1, [.coffee], apple: "shared")
  let cafe = kinded("second", "Cafe", 1, [.drinks], apple: "shared")
  let pins = [bar, cafe]
  for filters in [
    MapFilters(kinds: [.coffee], search: "cafe"),
    MapFilters(kinds: [.coffee], scope: .save("second")),
    MapFilters(search: "bar", scope: .save("second")),
  ] {
    let lifted = filters.showing([bar.id, "missing"], saved: pins, visits: [])
    let scene = MapScene(saved: pins, discover: [], visits: [], filters: lifted)
    #expect(scene.visible.map(\.id) == [bar.id])
    #expect(lifted != MapFilters())
  }
  let compatible = MapFilters(kinds: [.drinks], search: "cafe", scope: .save("second"))
  #expect(compatible.showing(cafe.id, saved: pins, visits: []) == compatible)
}
