import Foundation
import Testing
@testable import ShelvrKit

private func row(_ pin: EditablePlace, item: String = "s1", _ kinds: [PlaceKind]) -> MapPlace {
  MapPlace(source: .saved(itemID: item), name: pin.name, lat: pin.lat ?? 0, lng: pin.lng ?? 0, appleId: pin.appleId,
    city: "Miami", category: nil, cuisine: nil, kinds: kinds)
}

private func filtersAfterShows(_ focus: MapFocus, start: MapFilters, lists: [[MapPlace]]) -> (MapFilters, shows: Int) {
  var filters = start
  var shows = 0
  func show(_ saved: [MapPlace]) -> (request: MapFocus, shown: MapFocus.Target)? {
    shows += 1
    let target = focus.target(in: saved)
    switch target {
    case let .pin(label, _): filters = filters.showing([label], saved: saved, visits: [])
    case .area: break
    case let .overview(labels, _): filters = filters.showing(labels, saved: saved, visits: [])
    }
    return target.matchedEveryPlace ? nil : (focus, target)
  }
  var pending = show(lists[0])
  for list in lists.dropFirst() {
    guard let request = pending, request.request.reshows(after: request.shown, in: list) else { continue }
    pending = show(list)
  }
  return (filters, shows)
}

@Test func aPlaceAddedDuringTheRevealIsShownWhenTheFreshListArrives() throws {
  let cafe = EditablePlace(name: "Joe's Cafe", city: "Miami", lat: 25.70, lng: -80.30, appleId: nil, category: nil)
  let tacos = EditablePlace(name: "Taco Stand", city: "Miami", lat: 25.71, lng: -80.31, appleId: nil, category: nil)
  let focus = try #require(MapFocus(itemID: "s1", overview: [cafe, tacos]))
  let retained = [row(cafe, [.coffee])]
  let live = [row(cafe, [.coffee]), row(tacos, [.food])]
  let (filters, shows) = filtersAfterShows(focus, start: MapFilters(kinds: [.coffee]), lists: [retained, retained, live])
  #expect(MapScene(saved: live, discover: [], visits: [], filters: filters).visible.contains { $0.id == live[1].id })
  #expect(shows == 2)
}

@Test func aKeptPlaceThatNeverResolvesIsShownOnceAndNeverReframesLater() throws {
  let cafe = EditablePlace(name: "Joe's Cafe", city: "Miami", lat: 25.70, lng: -80.30, appleId: nil, category: nil)
  let tacos = EditablePlace(name: "Taco Stand", city: "Miami", lat: 25.71, lng: -80.31, appleId: nil, category: nil)
  let focus = try #require(MapFocus(itemID: "s1", overview: [cafe, tacos]))
  let newer = row(tacos, item: "s2", [.food])
  let lists = [[row(cafe, [.coffee])], [row(cafe, [.coffee]), newer], [row(cafe, [.coffee]), newer, row(cafe, item: "s3", [])]]
  #expect(filtersAfterShows(focus, start: MapFilters(), lists: lists).shows == 1)
}

@Test func aFirstShareWithOnePlaceKeptUnderANewerSaveStillLiftsTheFilterForTheOthers() throws {
  let cafe = EditablePlace(name: "Joe's Cafe", city: "Miami", lat: 25.70, lng: -80.30, appleId: nil, category: nil)
  let tacos = EditablePlace(name: "Taco Stand", city: "Miami", lat: 25.71, lng: -80.31, appleId: nil, category: nil)
  let focus = try #require(MapFocus(itemID: "s1", overview: [cafe, tacos]))
  let fresh = [row(cafe, [.coffee]), row(tacos, item: "s2", [.food])]
  let (filters, _) = filtersAfterShows(focus, start: MapFilters(kinds: [.food]), lists: [[], [], fresh])
  #expect(MapScene(saved: fresh, discover: [], visits: [], filters: filters).visible.contains { $0.id == fresh[0].id })
}

@Test func anUnplacedSpotOpensItsSheetOnceTheMapListsIt() throws {
  let tacos = EditablePlace(name: "Taco Stand", city: nil, lat: 25.71, lng: -80.31, appleId: nil, category: nil)
  let cafe = EditablePlace(name: "Joe's Cafe", city: "Miami", lat: 25.70, lng: -80.30, appleId: nil, category: nil)
  let single = try #require(MapFocus(itemID: "s1", pin: tacos))
  let retained = [row(cafe, [.coffee])]
  let fresh = [row(cafe, [.coffee]), row(tacos, [.food])]
  #expect(filtersAfterShows(single, start: MapFilters(kinds: [.coffee]), lists: [retained, retained, fresh]).shows == 2)
  #expect(filtersAfterShows(single, start: MapFilters(), lists: [retained, retained, retained]).shows == 1)
}

@Test func aPendingOverviewNeverReframesWhenFewerPlacesResolve() throws {
  let cafe = EditablePlace(name: "Joe's Cafe", city: "Miami", lat: 25.70, lng: -80.30, appleId: nil, category: nil)
  let tacos = EditablePlace(name: "Taco Stand", city: "Miami", lat: 25.71, lng: -80.31, appleId: nil, category: nil)
  let focus = try #require(MapFocus(itemID: "s1", overview: [cafe, tacos]))
  let lists = [[row(cafe, [.coffee])], [row(cafe, item: "s2", [.coffee])], [row(cafe, [.coffee])]]
  #expect(filtersAfterShows(focus, start: MapFilters(), lists: lists).shows == 1)
}

@Test func aPlaceThatStartsMatchingWhileAnotherStopsIsStillShown() throws {
  let cafe = EditablePlace(name: "Joe's Cafe", city: "Miami", lat: 25.70, lng: -80.30, appleId: nil, category: nil)
  let tacos = EditablePlace(name: "Taco Stand", city: "Miami", lat: 25.71, lng: -80.31, appleId: nil, category: nil)
  let focus = try #require(MapFocus(itemID: "s1", overview: [cafe, tacos]))
  let retained = [row(cafe, [.coffee])]
  let live = [row(cafe, item: "s2", [.coffee]), row(tacos, [.food])]
  let (filters, shows) = filtersAfterShows(focus, start: MapFilters(kinds: [.coffee]), lists: [retained, live])
  #expect(MapScene(saved: live, discover: [], visits: [], filters: filters).visible.contains { $0.id == live[1].id })
  #expect(shows == 2)
}
