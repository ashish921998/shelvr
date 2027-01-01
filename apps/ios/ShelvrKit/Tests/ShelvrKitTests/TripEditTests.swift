import ConvexMobile
import Foundation
import Testing
@testable import ShelvrKit

@Test func tripDayLinksAndOptionalStopTimesMatchTheContract() {
  #expect(TripEdit.day(0, count: 3) == 0)
  #expect(TripEdit.day(2, count: 3) == 2)
  #expect(TripEdit.day(18, count: 3) == 1)
  for value in ["", "00:00", "23:59"] { #expect(TripEdit.validTime(value)) }
  for value in ["24:00", "1:00", "12:60"] { #expect(!TripEdit.validTime(value)) }
}

@Test(arguments: [
  #"{"itemId":"save","name":"Cafe","location":{"lat":38.75,"lng":-9.14,"appleId":"B"}}"#,
  #"{"itemId":"save","name":"Cafe","location":{"lat":38.75,"lng":-9.14}}"#,
  #"{"itemId":"save","name":"Cafe"}"#
])
func savedTripStopSendsTheLocationFromThePicker(row: String) throws {
  let data = Data(row.utf8)
  let place = try JSONDecoder().decode(TripSavePlace.self, from: data)
  let encoded = try place.arguments.convexEncode()
  let sent = try #require(JSONSerialization.jsonObject(with: Data(encoded.utf8)) as? NSDictionary)
  var expected = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
  expected["kind"] = "save"
  #expect(sent.isEqual(to: expected))
}

@Test func searchLabelsUseTheSameVenueRulesAsTheTrip() throws {
  let trip = try JSONDecoder().decode(CityTrip.self, from: Data("""
    {"city":"Lisbon","days":[[{"_id":"stop","name":"Santa Joana","lat":0,"lng":0,"appleId":"one"}]],"unplanned":[]}
    """.utf8))
  func candidate(_ name: String, _ id: String?, _ lng: Double) -> TripSearchPlace {
    TripSearchPlace(name: name, lat: 0, lng: lng, appleId: id, category: nil, area: nil)
  }
  #expect(TripEdit.alreadyOnTrip(candidate("Alias", "one", 3), trip: trip))
  #expect(!TripEdit.alreadyOnTrip(candidate("Santa Joana", "two", 0), trip: trip))
  #expect(TripEdit.alreadyOnTrip(candidate("Locke de Santa Joana", nil, 0.001), trip: trip))
  #expect(!TripEdit.alreadyOnTrip(candidate("Santa Joana", nil, 1), trip: trip))
}

@Test func renameCountsOnlyARealChange() {
  #expect(!TripEdit.renamed("  Lisbon   trip ", from: "Lisbon trip"))
  #expect(TripEdit.renamed("Lisbon", from: "Lisbon trip"))
  #expect(TripEdit.renamed("", from: "Lisbon trip"))
  #expect(!TripEdit.renamed(" ", from: nil))
}

@Test func tripShareLinksPointAtTheDeploymentSite() throws {
  let cloud = try AppEnvironment(variant: .development, convexURL: URL(string: "https://quiet-otter-123.convex.cloud")!)
  #expect(cloud.tripShareURL(token: "abc123")?.absoluteString == "https://quiet-otter-123.convex.site/trip/shared/abc123")
  let local = try AppEnvironment(variant: .development, convexURL: URL(string: "http://127.0.0.1:3210")!)
  #expect(local.tripShareURL(token: "abc123") == nil)
}

@MainActor @Test func tripInviteSharesTheExistingLinkWithoutCreatingOne() async throws {
  let backend = try offlineBackend(convexURL: "https://quiet-otter-123.convex.cloud")
  let url = try await backend.tripInviteURL("trip", existing: "abc123")
  #expect(url.absoluteString == "https://quiet-otter-123.convex.site/trip/shared/abc123")
}

@Test func inviteConfirmsOnlyBeforeMakingANewPublicLink() {
  #expect(TripEdit.confirmsInvite(existing: nil))
  #expect(!TripEdit.confirmsInvite(existing: "abc123"))
}
