import Foundation
import Testing
@testable import ShelvrKit

private let austinSpots = [
  MapPlace.starter(reel: "austin", index: 0, name: "Austin Motel", lat: 30.251748, lng: -97.749094, city: "Austin"),
  MapPlace.starter(reel: "austin", index: 1, name: "Heritage Boot", lat: 30.246645, lng: -97.751175, city: "Austin"),
  MapPlace.starter(reel: "austin", index: 2, name: "Jo's Coffee", lat: 30.251084, lng: -97.749345, city: "Austin"),
]

@Test func aNewMapOpensOnTheStarterCityAndShowsItsSpots() {
  let scene = MapScene(saved: [], discover: [], visits: [], filters: .init(), starter: austinSpots)
  #expect(scene.opening == austinSpots)
  #expect(scene.visible.map(\.name) == ["Austin Motel", "Heritage Boot", "Jo's Coffee"])
  #expect(scene.starters == austinSpots)
  #expect(scene.visible.allSatisfy { $0.isStarter })
  #expect(scene.visible.allSatisfy { !$0.isSaved })
}

@Test func starterSpotsWaitForSavesToLoadAndLeaveOnceThePersonHasAny() {
  let loading = MapScene(saved: nil, discover: [], visits: [], filters: .init(), starter: austinSpots)
  #expect(loading.opening == nil)
  #expect(loading.starters.isEmpty)

  let own = MapPlace(source: .saved(itemID: "1"), name: "Franklin Barbecue", lat: 30.2701, lng: -97.7313,
    appleId: nil, city: "Austin", category: nil, cuisine: nil, kinds: [.food])
  let scene = MapScene(saved: [own], discover: [], visits: [], filters: .init(), starter: austinSpots)
  #expect(scene.starters.isEmpty)
  #expect(scene.visible == [own])
  #expect(scene.opening == [own])
}

@Test func aDiscoverPlaceReplacesTheStarterSpotItNames() {
  let motel = MapPlace(source: .discover(placeID: "p1", features: []), name: "Austin Motel", lat: 30.25175, lng: -97.74909,
    appleId: "A1", city: "Austin", category: nil, cuisine: nil, kinds: [.stay])
  let scene = MapScene(saved: [], discover: [motel], visits: [], filters: .init(), starter: austinSpots)
  #expect(scene.visible.map(\.name).sorted() == ["Austin Motel", "Heritage Boot", "Jo's Coffee"])
  #expect(scene.visible.first { $0.name == "Austin Motel" }?.isStarter == false)
  #expect(scene.starters.count == 2)
}

@Test func theNearestStarterCityMustBeWithinReach() {
  let anchors = [
    StarterCity.Anchor(id: "austin", lat: 30.25, lng: -97.75),
    StarterCity.Anchor(id: "dallas", lat: 32.8, lng: -96.79),
  ]
  #expect(StarterCity.nearest(latitude: 30.4, longitude: -97.7, among: anchors) == "austin")
  #expect(StarterCity.nearest(latitude: 32.9, longitude: -96.8, among: anchors) == "dallas")
  #expect(StarterCity.nearest(latitude: 19.07, longitude: 72.88, among: anchors) == nil)
}

@Test func thePickedCityLeadsTheStarterReels() {
  #expect(StarterCity.ordered(["amsterdam", "austin", "berlin"], first: "berlin") == ["berlin", "amsterdam", "austin"])
  #expect(StarterCity.ordered(["amsterdam", "austin"], first: nil) == ["amsterdam", "austin"])
  #expect(StarterCity.ordered(["amsterdam", "austin"], first: "atlantis") == ["amsterdam", "austin"])
}

@Test func starterReelsShowUntilTheLibraryHasAFewSaves() {
  #expect(StarterCity.shows(saveCount: 0))
  #expect(StarterCity.shows(saveCount: 2))
  #expect(!StarterCity.shows(saveCount: 3))
}

@Test func aSavedReelIsRecognisedWhateverItsLinkShape() throws {
  let reel = try #require(URL(string: "https://www.instagram.com/reel/Da1LtsNRybN/"))
  #expect(StarterCity.isSaved(reel, among: [nil, "https://instagram.com/reel/Da1LtsNRybN"]))
  #expect(StarterCity.isSaved(reel, among: ["https://www.instagram.com/reel/Da1LtsNRybN/?igsh=abc"]))
  #expect(!StarterCity.isSaved(reel, among: ["https://www.instagram.com/reel/Other/"]))
}
