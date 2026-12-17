import Foundation
import MapKit
import Testing
@testable import ShelvrInbox

@Test func aSearchQueryIsOneTrimmedLineOrNothing() {
  #expect(PlaceSearch.query("  Tartine \n  Bakery\t") == "Tartine Bakery")
  #expect(PlaceSearch.query(" \n ") == nil)
  #expect(PlaceSearch.query(String(repeating: "a", count: 500))?.count == 200)
}

@Test func noResultsAndFailuresAreTold() {
  #expect(PlaceSearch.outcome([]) == .none)
  #expect(PlaceSearch.outcome(MKError(.placemarkNotFound)) == .none)
  #expect(PlaceSearch.outcome(MKError(.serverFailure)) == .failed)
  #expect(PlaceSearch.outcome(URLError(.notConnectedToInternet)) == .failed)
}

@Test func resultsDropRepeatsAndKeepTheTopFive() {
  let places = (0..<8).map { PickedPlace(name: "Spot \($0)", city: "Lisbon", address: nil, lat: 38.7, lng: Double($0), category: nil) }
  guard case .found(let found) = PlaceSearch.outcome([places[0]] + places) else { Issue.record("no places"); return }
  #expect(found.map(\.name) == ["Spot 0", "Spot 1", "Spot 2", "Spot 3", "Spot 4"])
}

@Test func applesCategoryNameMatchesTheServerPins() {
  #expect(PickedPlace.category(MKPointOfInterestCategory.bakery.rawValue) == "Bakery")
}

@Test func aPickedPlaceRoundTripsThroughTheInbox() throws {
  let place = PickedPlace(name: "Café Lua", city: "Porto", address: "Rua 1", lat: 41.1, lng: -8.6, category: "Cafe")
  let payload = try place.payload()
  #expect(payload.kind == .place)
  #expect(payload.operationID.hasPrefix("place:"))
  #expect(try PickedPlace.decode(payload.value) == place)
}

@Test func plainTextSharesOfferPicksOrSaveNothing() {
  let copy = Copy(locale: "en", messages: [:])
  let place = PickedPlace(name: "Tartine", city: "San Francisco", address: nil, lat: 37.7, lng: -122.4, category: nil)
  let picks = ShareSheetState(.found([place]))
  #expect(picks.action == .publish)
  #expect(picks.title(copy) == "placeSearch.pick")
  let none = ShareSheetState(.none)
  #expect(none.action == .done)
  #expect(none.title(copy) == "placeSearch.none")
  #expect(none.detail(copy, pinsChecked: false) == "placeSearch.noneDetail")
  let failed = ShareSheetState(.failed)
  #expect(failed.action == .retryInput)
  #expect(failed.title(copy) == "placeSearch.failed")
  #expect(ShareSheetState.searchingPlaces.action == nil)
}
