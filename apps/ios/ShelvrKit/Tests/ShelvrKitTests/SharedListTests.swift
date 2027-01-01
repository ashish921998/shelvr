import Foundation
import Testing
@testable import ShelvrKit

private actor SharePlaceFFI: FakeFFI {
  private(set) var location: String?

  func mutation(name: String, args: [String: String]) async throws -> String {
    #expect(name == "sharedLists:addSavePlaces")
    location = args["location"]
    return "1"
  }
}

@Test @MainActor func sharingASavedBranchSendsTheSelectedPoint() async throws {
  let ffi = SharePlaceFFI()
  let backend = try offlineBackend(ffi: ffi)
  for id in [nil, "B"] {
    let selected = ListSavePlace(itemId: "save", name: "Cafe Uno", city: "Lisbon", appleId: id, lat: 38.75, lng: -9.14)
    let added = try await backend.addSavedPlace(selected, to: "list")
    #expect(added)
    let encoded = try #require(await ffi.location)
    let location = try #require(JSONSerialization.jsonObject(with: Data(encoded.utf8)) as? [String: Any])
    #expect(location["lat"] as? Double == selected.lat)
    #expect(location["lng"] as? Double == selected.lng)
    #expect(location["appleId"] as? String == id)
  }
}

@Test func aMembersWentFlagBelongsOnlyToThatMember() throws {
  let json = """
    {"_id":"list","name":"Lisbon","inviteToken":"abc","isOwner":false,"covered":true,
    "cities":["Lisbon"],"members":[],"places":[
    {"_id":"a","name":"A","city":"Lisbon","isNew":false,"addedByYou":false,"wentBy":[{"isYou":false}]},
    {"_id":"b","name":"B","city":"Lisbon","isNew":false,"addedByYou":true,"wentBy":[{"isYou":true}]},
    {"_id":"c","name":"C","city":"Lisbon","visitedAt":1,"isNew":false,"addedByYou":false}]}
    """
  let row = try JSONDecoder().decode(SharedListDetail.self, from: Data(json.utf8))
  #expect(row.inviteURL(preview: true).absoluteString == "shelvr-preview://list-invite/abc")
  #expect(row.places.map(\.went) == [false, true, false])
  #expect(AppLink(row.inviteURL(preview: false).absoluteString)?.path == ["list-invite", "abc"])
}

@Test func remoteSearchRecognizesANearbyNamesakeWithOneAppleID() throws {
  let json = """
    {"_id":"one","name":"Santa Joana","city":"Lisboa","addedByYou":true,"isNew":false,
    "itemId":"save","lat":38.721,"lng":-9.14}
    """
  let place = try JSONDecoder().decode(SharedListDetail.Place.self, from: Data(json.utf8))
  #expect(place.matches(name: "Locke de Santa Joana", lat: 38.72, lng: -9.14, apple: "A-1", item: nil))
  #expect(!place.matches(name: "Santa Joana", lat: 38.8, lng: -9.14, apple: "A-1", item: nil))
}

@Test func thePlannerOnlyOffersCitiesWithPlacesOnThisList() {
  func picker(cities: [String], places: [String]) -> PlanRoutes.ListCities {
    let rows = places.enumerated().map { index, city in
      SharedListDetail.Place(_id: String(index), name: "Place", city: city, itemId: nil, addedByName: nil,
        appleId: nil, lat: nil, lng: nil, isNew: false, visitedAt: nil, addedByYou: false, wentBy: nil)
    }
    return PlanRoutes.ListCities(SharedListDetail(_id: "list", name: "Weekend", inviteToken: "abc",
      isOwner: false, covered: true, trips: nil, members: [], places: rows, cities: cities))
  }
  let cities = ["São Paulo", "Lisbon", "Kyoto", " "]
  #expect(PlanRoutes.ListCities(nil) == .gone)
  #expect(picker(cities: [], places: []) == .empty)
  #expect(picker(cities: cities, places: []) == .empty)
  #expect(picker(cities: cities, places: [" ", "\t"]) == .empty)
  #expect(picker(cities: cities, places: ["KYOTO", " são   paulo ", "Kyoto"]) == .available(["São Paulo", "Kyoto"]))
}

@Test func listPlansCarryTheListAndChosenCityIntoBothPlanners() {
  let city = "Rio + São Paulo"
  let trip = AppLink.plan(.trip(nil), city: city, listID: "list")
  let evening = AppLink.goOut(city: city, listID: "list")
  #expect(PlanRoutes.destination(trip) == .trip(city: city, listID: "list", start: nil))
  #expect(PlanRoutes.destination(evening) == .goOut(city: city, listID: "list", day: nil))
}

@Test func sharedListPickerUsesServerPlaceIdentity() throws {
  struct Vector: Decodable {
    struct Candidate: Decodable {
      let name: String
      let lat, lng: Double
      let appleId, itemId: String?
    }
    let existing: SharedListDetail.Place
    let candidate: Candidate
    let matches: Bool
  }
  let url = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../../TestData/shared-list-place-identity.json")
  let vectors = try JSONDecoder().decode([Vector].self, from: Data(contentsOf: url))
  for vector in vectors {
    let candidate = vector.candidate
    #expect(vector.existing.matches(name: candidate.name, lat: candidate.lat, lng: candidate.lng,
      apple: candidate.appleId, item: candidate.itemId) == vector.matches)
  }
}
