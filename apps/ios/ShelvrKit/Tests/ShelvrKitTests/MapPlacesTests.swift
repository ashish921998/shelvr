import Foundation
import Testing
@testable import ShelvrKit

@Test func mapPlaceRulesMatchExpo() throws {
  struct Golden: Decodable {
    let saved: [MapPlace.SavedRow]
    let discover: [MapPlace.DiscoverRow]
    let visits: [MapVisit]
    let beside, went: [String]
    let emoji: [String?]
  }
  let file = try #require(Bundle.module.url(forResource: "map-places", withExtension: "json"))
  let golden = try JSONDecoder().decode(Golden.self, from: Data(contentsOf: file))
  let saved = golden.saved.map(\.place)
  let scene = MapScene(saved: saved, discover: golden.discover.map(\.place), visits: golden.visits, filters: .init())
  let discoverIDs = scene.visible.compactMap { place -> String? in
    guard case let .discover(placeID, _) = place.source else { return nil }
    return placeID
  }
  #expect(discoverIDs == golden.beside)
  #expect(saved.map(\.emoji) == golden.emoji)
  #expect(zip(golden.saved, saved).filter { scene.visited.contains($0.1.id) }.map { $0.0.itemId } == golden.went)
}

@Test func mapShowsSixCategoriesInStableOrderWhenTheyHaveMatches() {
  let places = PlaceKind.allCases.reversed().map { kind in
    MapPlace(source: .saved(itemID: kind.rawValue), name: kind.rawValue, lat: 0, lng: 0,
      appleId: nil, city: nil, category: nil, cuisine: nil, kinds: [kind])
  }
  let scene = MapScene(saved: places, discover: [], visits: [], filters: .init())
  #expect(scene.chips == [.food, .coffee, .activities, .drinks, .dessert, .shopping])
  let searched = MapScene(saved: places, discover: [], visits: [], filters: .init(search: "shopping"))
  #expect(searched.chips == [.shopping])

  let sparse = places.filter { $0.kinds == [.shopping] }
  let selected = MapScene(saved: sparse, discover: [], visits: [], filters: .init(kinds: [.dessert]))
  #expect(selected.chips == [.dessert, .shopping])
  #expect(selected.visible.isEmpty)
}

@Test func chipCountsIgnoreTheSelectedKindsSoEachChipSaysWhatATapAdds() {
  let places = [[PlaceKind.food], [.food, .drinks], [.coffee]].enumerated().map { index, kinds in
    MapPlace(source: .saved(itemID: String(index)), name: String(index), lat: 0, lng: 0,
      appleId: nil, city: nil, category: nil, cuisine: nil, kinds: kinds)
  }
  let scene = MapScene(saved: places, discover: [], visits: [], filters: .init(kinds: [.food]))
  #expect(scene.visible.count == 2)
  #expect(scene.chipCounts == [.food: 2, .drinks: 1, .coffee: 1])
}

@Test func nameMatchesAppearAheadOfCityMatchesBeforeTruncation() throws {
  let rows = (1...6).map { i in
    ["itemId": String(i), "name": i == 6 ? "Café Berlin" : "Spot", "city": "Cafe town",
      "lat": 0.0, "lng": 0.0, "kinds": []] as [String: Any]
  }
  let places = try JSONDecoder().decode([MapPlace.SavedRow].self, from: JSONSerialization.data(withJSONObject: rows)).map(\.place)
  let scene = MapScene(saved: places, discover: [], visits: [], filters: .init(search: "cafe"))
  #expect(scene.visible.prefix(5).map(\.source) == ["6", "1", "2", "3", "4"].map { .saved(itemID: $0) })
}

@Test func separateAppleVenuesAtTheSameCoordinatesHaveIndependentVisitState() throws {
  let rows = """
    [{"itemId":"same","appleId":"A","name":"Market","lat":1,"lng":2,"kinds":[]},
    {"itemId":"same","appleId":"B","name":"Market","lat":1,"lng":2,"kinds":[]}]
    """
  let marks = """
    [{"key":"market","spots":[{"appleId":"A","lat":1,"lng":2}]}]
    """
  let places = try JSONDecoder().decode([MapPlace.SavedRow].self, from: Data(rows.utf8)).map(\.place)
  let visits = try JSONDecoder().decode([MapVisit].self, from: Data(marks.utf8))
  #expect(places[0].id != places[1].id)
  #expect(MapVisit.visitedIDs(visits, among: places) == [places[0].id])
}

@Test func modifierLetterApostrophesRemainInLegacyVisitKeys() throws {
  #expect(PlaceIdentity.key("Kaʼa Café") == "kaʼacafe")
  #expect(PlaceIdentity.key("L’Atelier") == "latelier")
  #expect(PlaceIdentity.key("a\u{200C}b") == "ab")
  #expect(PlaceIdentity.words("Kaʼa Café") == ["kaa", "cafe"])
}

@Test func openingWithAnActiveSearchFitsTheMatchingCityWhenSavedDataArrives() throws {
  let data = """
    [{"itemId":"one","name":"A","city":"Paris","lat":48,"lng":2,"kinds":[]},
    {"itemId":"two","name":"B","city":"Paris","lat":48,"lng":2,"kinds":[]},
    {"itemId":"three","name":"C","city":"Tokyo","lat":35,"lng":139,"kinds":[]}]
    """
  let saved = try JSONDecoder().decode([MapPlace.SavedRow].self, from: Data(data.utf8)).map(\.place)
  let search = MapFilters(search: "Tokyo")
  #expect(MapScene(saved: nil, discover: [], visits: [], filters: search).opening == nil)
  #expect(MapScene(saved: saved, discover: [], visits: [], filters: search).opening?.map(\.city) == ["Tokyo"])
  #expect(MapScene(saved: saved, discover: [], visits: [], filters: .init(search: "Nowhere")).opening == nil)
  #expect(MapScene(saved: saved, discover: [], visits: [], filters: .init()).opening?.map(\.city) == ["Paris", "Paris"])
}

@Test func visitFiltersHideDiscoverAndFallBackToAllWhenNoSavedPlaceIsVisited() throws {
  let savedRows = """
    [{"itemId":"one","name":"Market","lat":1,"lng":2,"kinds":["food"]},
     {"itemId":"two","name":"Bakery","lat":5,"lng":6,"kinds":["dessert"]}]
    """
  let discoverRows = """
    [{"_id":"three","appleId":"apple-three","name":"Cafe","city":"Paris","lat":3,"lng":4,"kinds":["coffee"]}]
    """
  let saved = try JSONDecoder().decode([MapPlace.SavedRow].self, from: Data(savedRows.utf8)).map(\.place)
  let discover = try JSONDecoder().decode([MapPlace.DiscoverRow].self, from: Data(discoverRows.utf8)).map(\.place)
  let visits = try JSONDecoder().decode([MapVisit].self, from: Data(#"[{"key":"market"}]"#.utf8))

  let went = MapScene(saved: saved, discover: discover, visits: visits, filters: .init(went: .went))
  #expect(went.showsWentSwitch && went.filters.went == .went)
  #expect(went.visible == [saved[0]] && went.opening == [saved[0]])
  #expect(went.chips == [.food])

  let want = MapScene(saved: saved, discover: discover, visits: visits, filters: .init(went: .want))
  #expect(want.visible == [saved[1]])

  let collapsed = MapScene(saved: saved, discover: discover, visits: [], filters: .init(went: .went))
  #expect(!collapsed.showsWentSwitch && collapsed.filters.went == .all)
  #expect(collapsed.visible == saved + discover)
}

@Test func typedMapRowsSkipUnknownKindsAndRequireSourceFields() throws {
  let known = Data(#"{"itemId":"save","name":"Cafe","lat":1,"lng":2,"kinds":["coffee","future-kind"]}"#.utf8)
  let saved = try JSONDecoder().decode(MapPlace.SavedRow.self, from: known).place
  #expect(saved.source == .saved(itemID: "save"))
  #expect(saved.kinds == [.coffee])

  let incomplete = Data(#"{"_id":"place","name":"Cafe","lat":1,"lng":2,"kinds":["coffee"]}"#.utf8)
  #expect(throws: DecodingError.self) {
    try JSONDecoder().decode(MapPlace.DiscoverRow.self, from: incomplete)
  }
  #expect(throws: DecodingError.self) {
    try JSONDecoder().decode(MapVisit.self, from: Data("{}".utf8))
  }
}

@Test func catalogSearchUsesSharedIdentityAndKeepsTheOwnersSave() throws {
  let queryResult = Data(#"{"_id":"shared","name":"Tea House","city":"Taipei","lat":25,"lng":121,"kinds":["coffee"],"source":"overture"}"#.utf8)
  let catalog = try JSONDecoder().decode(MapPlace.CatalogRow.self, from: queryResult)
  #expect(catalog.place.appleId == nil)
  #expect(catalog.place.id == "discover:shared")
  #expect(catalog.source == "overture")
  #expect(MapPlace.search([catalog.place], catalog: [catalog.place], query: "tea house") == [catalog.place])

  let discover = Data("""
    [{"_id":"north","name":"Tea House","city":"Taipei","lat":25.0001,"lng":121,"appleId":"tea","kinds":["coffee"]},
    {"_id":"south","name":"Tea House","city":"Taipei","lat":24.9999,"lng":121,"appleId":"different","kinds":["coffee"]}]
    """.utf8)
  let branches = try JSONDecoder().decode([MapPlace.DiscoverRow].self, from: discover).map(\.place)
  #expect(MapPlace.search(branches, catalog: [catalog.place], query: "tea house") == [catalog.place] + branches)
  let indexed = MapScene(saved: [], discover: branches, visits: [], filters: .init(search: "tea-house"), catalog: [catalog.place])
  #expect(indexed.visible == [catalog.place])

  let save = Data(#"{"itemId":"private","name":"Tea House","city":"Taipei","lat":25,"lng":121,"appleId":"tea","kinds":["coffee"]}"#.utf8)
  let personal = try JSONDecoder().decode(MapPlace.SavedRow.self, from: save).place
  let savedMatch = MapScene(saved: [personal], discover: [], visits: [], filters: .init(search: "tea-house"), catalog: [branches[0]])
  #expect(savedMatch.visible == [personal])

  let noApple = Data(#"{"itemId":"unkeyed","name":"Tea House","city":"Taipei","lat":25,"lng":121,"kinds":["coffee"]}"#.utf8)
  let unkeyed = try JSONDecoder().decode(MapPlace.SavedRow.self, from: noApple).place
  let found = MapScene(saved: [unkeyed], discover: [], visits: [], filters: .init(search: "tea house"), catalog: [branches[0]])
  #expect(found.visible == [unkeyed, branches[0]])
}

@Test func placePhotoIsHttpsAndOnlyForSinglePlaceSaves() throws {
  let url = try #require(URL(string: "https://example.com/cover.jpg"))
  let rows = """
    [{"itemId":"single","name":"A","lat":1,"lng":2,"kinds":[],"imageUrl":"\(url)"},
     {"itemId":"list","name":"B","lat":1,"lng":2,"kinds":[],"imageUrl":"\(url)"},
     {"itemId":"list","name":"C","lat":1,"lng":2,"kinds":[]},
     {"itemId":"missing","name":"E","lat":1,"lng":2,"kinds":[]},
     {"itemId":"plain","name":"F","lat":1,"lng":2,"kinds":[],"imageUrl":"http://example.com/cover.jpg"},
     {"itemId":"invalid","name":"G","lat":1,"lng":2,"kinds":[],"imageUrl":"file:///cover.jpg"},
     {"itemId":"hostless","name":"H","lat":1,"lng":2,"kinds":[],"imageUrl":"https:cover.jpg"}]
    """
  let saved = MapPlace.saved(try JSONDecoder().decode([MapPlace.SavedRow].self, from: Data(rows.utf8)))
  #expect(saved.map(\.photo) == [url, nil, nil, nil, nil, nil, nil])
}

@Test func cityInViewScopesChipCountsAndThePlacesList() {
  func place(_ id: String, _ name: String, _ city: String?, _ kinds: [PlaceKind]) -> MapPlace {
    MapPlace(source: .saved(itemID: id), name: name, lat: 0, lng: 0,
      appleId: nil, city: city, category: nil, cuisine: nil, kinds: kinds)
  }
  let places = [
    place("1", "Sant Pau", "Barcelona", [.activities]),
    place("2", "Casa Vicens", " barcelona ", [.activities]),
    place("3", "Belém Tower", "Lisbon", [.activities]),
    place("4", "Bar Marsella", "Barcelona", [.drinks]),
  ]
  let everywhere = MapScene(saved: places, discover: [], visits: [], filters: .init())
  #expect(everywhere.chipCounts == [.activities: 3, .drinks: 1])
  #expect(everywhere.cityPlaces.isEmpty)

  let barcelona = MapScene(saved: places, discover: [], visits: [], filters: .init(), city: "Barcelona")
  #expect(barcelona.chipCounts == [.activities: 2, .drinks: 1])
  #expect(barcelona.cityPlaces.map(\.name) == ["Bar Marsella", "Casa Vicens", "Sant Pau"])

  let lisbon = MapScene(saved: places, discover: [], visits: [], filters: .init(), city: "Lisbon")
  #expect(lisbon.chips == [.activities])

  let filtered = MapScene(saved: places, discover: [], visits: [], filters: .init(kinds: [.drinks]), city: "Barcelona")
  #expect(filtered.cityPlaces.map(\.name) == ["Bar Marsella"])
  #expect(filtered.chipCounts == [.activities: 2, .drinks: 1])
}

@Test func calendarSuggestionsPreferWantToGoInTheCity() throws {
  func place(_ id: String, _ name: String, _ city: String?, apple: String? = nil) -> MapPlace {
    MapPlace(source: .saved(itemID: id), name: name, lat: 0, lng: 0,
      appleId: apple, city: city, category: nil, cuisine: nil, kinds: [.food])
  }
  let saved = [
    place("1", "Market", "Barcelona"),
    place("2", "Bar Marsella", " barcelona "),
    place("3", "Bar Marsella", "Barcelona"),
    place("4", "Belém Tower", "Lisbon"),
    place("5", "Casa Vicens", "Barcelona", apple: "cv"),
    place("6", "Sant Pau", "Barcelona"),
  ]
  let visits = try JSONDecoder().decode([MapVisit].self, from: Data(#"[{"key":"market"}]"#.utf8))

  let barcelona = MapPlace.suggestions(saved: saved, visits: visits, city: "Barcelona")
  #expect(barcelona.map(\.name) == ["Bar Marsella", "Casa Vicens", "Sant Pau"])

  let two = MapPlace.suggestions(saved: Array(saved.prefix(2)), visits: visits, city: "Barcelona")
  #expect(two.map(\.name) == ["Bar Marsella", "Market"])

  let branches = [
    MapPlace(source: .saved(itemID: "7"), name: "Federal Café", lat: 41.380, lng: 2.170,
      appleId: nil, city: "Barcelona", category: nil, cuisine: nil, kinds: [.coffee]),
    MapPlace(source: .saved(itemID: "8"), name: "Federal Café", lat: 41.375, lng: 2.160,
      appleId: nil, city: "Barcelona", category: nil, cuisine: nil, kinds: [.coffee]),
  ]
  let spot = try JSONDecoder().decode([MapVisit].self,
    from: Data(#"[{"key":"federalcafe","name":"Federal Café","spots":[{"lat":41.380,"lng":2.170}]}]"#.utf8))
  #expect(MapPlace.suggestions(saved: branches, visits: spot, city: "Barcelona").map(\.id) == [branches[1].id])

  let mixed = [place("9", "Casa Vicens", "Barcelona", apple: "cv"), place("10", "Casa Vicens", "Barcelona")]
  #expect(MapPlace.suggestions(saved: mixed, visits: [], city: "Barcelona").map(\.id) == [mixed[0].id])
  #expect(MapPlace.suggestions(saved: mixed.reversed(), visits: [], city: "Barcelona").map(\.id) == [mixed[1].id])
  let chain = [place("11", "Federal", "Barcelona", apple: "f1"), place("12", "Federal", "Barcelona", apple: "f2")]
  #expect(MapPlace.suggestions(saved: chain, visits: [], city: "Barcelona").map(\.id) == chain.map(\.id))

  #expect(MapPlace.suggestions(saved: saved, visits: visits, city: "Porto").isEmpty)
  #expect(MapPlace.suggestions(saved: saved, visits: visits, city: nil).isEmpty)
}

@Test func aPlaceSheetResolvesItsVisitAgainstEverySameNameBranch() throws {
  let rows = """
    [{"itemId":"one","name":"Blue Bottle","lat":37.775,"lng":-122.4194,"kinds":[]},
    {"itemId":"two","name":"Blue Bottle","lat":37.776,"lng":-122.4194,"kinds":[]}]
    """
  let marks = """
    [{"key":"bluebottle","spots":[{"lat":37.775,"lng":-122.4194}]}]
    """
  let places = try JSONDecoder().decode([MapPlace.SavedRow].self, from: Data(rows.utf8)).map(\.place)
  let visits = try JSONDecoder().decode([MapVisit].self, from: Data(marks.utf8))
  #expect(MapVisit.visitedIDs(visits, among: places) == [places[0].id])
  #expect(MapVisit.isVisited(places[0], visits, among: places))
  #expect(!MapVisit.isVisited(places[1], visits, among: places))

  let fromSave = try #require(MapPlace.saved(itemID: "three",
    pin: EditablePlace(name: "Blue Bottle", city: nil, lat: 37.775, lng: -122.4194, appleId: nil, category: nil)))
  #expect(MapVisit.isVisited(fromSave, visits, among: places))
  let otherBranch = try #require(MapPlace.saved(itemID: "three",
    pin: EditablePlace(name: "Blue Bottle", city: nil, lat: 37.776, lng: -122.4194, appleId: nil, category: nil)))
  #expect(!MapVisit.isVisited(otherBranch, visits, among: places))
}

@Test func aSavePinWithoutCoordinatesHasNoPlacePage() {
  #expect(MapPlace.saved(itemID: "one", pin: EditablePlace(name: "Somewhere", city: nil, lat: nil, lng: 2, appleId: nil, category: nil)) == nil)
}

@Test func aSavePinMergedIntoAnotherSavesMapRowReadsThatRowsVisit() throws {
  for apple in ["", #","appleId":"A""#] {
    let rows = #"[{"itemId":"x","name":"Blue Bottle","lat":37.775,"lng":-122.4194,"kinds":[]\#(apple)}]"#
    let marks = #"[{"key":"bluebottle","spots":[{"lat":37.775,"lng":-122.4194\#(apple)}]}]"#
    let saved = try JSONDecoder().decode([MapPlace.SavedRow].self, from: Data(rows.utf8)).map(\.place)
    let visits = try JSONDecoder().decode([MapVisit].self, from: Data(marks.utf8))
    let pin = try #require(MapPlace.saved(itemID: "p",
      pin: EditablePlace(name: "Blue Bottle", city: nil, lat: 37.7755, lng: -122.4194, appleId: nil, category: nil)))
    #expect(pin.sameVenue(in: saved) == saved[0])
    #expect(MapVisit.isVisited(pin, visits, among: saved))
  }
}

@Test func exactNamesLeadMapResultsBeforeTheFiveRowCutoff() {
  let prefix = (1...6).map { index in
    MapPlace(source: .saved(itemID: String(index)), name: "Luna Cafe \(index)", lat: 0, lng: 0,
      appleId: nil, city: nil, category: nil, cuisine: nil, kinds: [])
  }
  let exact = MapPlace(source: .saved(itemID: "exact"), name: "Lúna Café", lat: 1, lng: 2,
    appleId: nil, city: nil, category: nil, cuisine: nil, kinds: [])
  let catalog = MapPlace(source: .discover(placeID: "d", features: []), name: "Luna Cafe", lat: 3, lng: 4,
    appleId: nil, city: nil, category: nil, cuisine: nil, kinds: [])
  let filters = MapFilters(search: " LUNA   cafe ")
  let local = MapScene(saved: prefix + [exact], discover: [], visits: [], filters: filters)
  #expect(local.visible == [exact] + prefix)
  let merged = MapScene(saved: prefix + [exact], discover: [], visits: [], filters: filters, catalog: [catalog])
  #expect(merged.visible == [exact, catalog] + prefix)
}
