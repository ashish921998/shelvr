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

@Test func starterPinsKeepTheMapFromReadingAsEmpty() {
  let withStarters = MapScene(saved: [], discover: [], visits: [], filters: .init(), starter: austinSpots)
  #expect(!withStarters.isEmpty)

  let empty = MapScene(saved: [], discover: [], visits: [], filters: .init())
  #expect(empty.isEmpty)

  let loading = MapScene(saved: nil, discover: [], visits: [], filters: .init(), starter: austinSpots)
  #expect(!loading.isEmpty)
}

@Test func aDiscoverPlaceReplacesTheStarterSpotItNames() {
  let motel = MapPlace(source: .discover(placeID: "p1", features: []), name: "Austin Motel", lat: 30.25175, lng: -97.74909,
    appleId: "A1", city: "Austin", category: nil, cuisine: nil, kinds: [.stay])
  let scene = MapScene(saved: [], discover: [motel], visits: [], filters: .init(), starter: austinSpots)
  #expect(scene.visible.map(\.name).sorted() == ["Austin Motel", "Heritage Boot", "Jo's Coffee"])
  #expect(scene.visible.first { $0.name == "Austin Motel" }?.isStarter == false)
  #expect(scene.starters.count == 2)
}

@Test func aCatalogResultReplacesTheStarterSpotItNames() {
  let motel = MapPlace(source: .discover(placeID: "p1", features: []), name: "Austin Motel", lat: 30.25175, lng: -97.74909,
    appleId: "A1", city: "Austin", category: nil, cuisine: nil, kinds: [.stay])
  let scene = MapScene(saved: [], discover: [], visits: [], filters: .init(search: "Austin Motel"), catalog: [motel],
    starter: austinSpots)
  #expect(scene.visible.filter { $0.name == "Austin Motel" }.count == 1)
  #expect(scene.visible.first { $0.name == "Austin Motel" }?.isStarter == false)
  #expect(scene.opening == [motel])
}

@Test func thePickedCityLeadsTheStarterReels() {
  #expect(StarterCity.ordered(["amsterdam", "austin", "berlin"], first: "berlin") == ["berlin", "amsterdam", "austin"])
  #expect(StarterCity.ordered(["amsterdam", "austin"], first: nil) == ["amsterdam", "austin"])
  #expect(StarterCity.ordered(["amsterdam", "austin"], first: "atlantis") == ["amsterdam", "austin"])
}

@Test func starterReelsShowUntilTheLibraryHasAFewSaves() {
  #expect(StarterCity.shows(saveCount: 0, cached: false))
  #expect(StarterCity.shows(saveCount: 2, cached: false))
  #expect(!StarterCity.shows(saveCount: 3, cached: false))
}

@Test func starterReelsWaitForAFreshLibrarySoAJustSharedReelIsNotOfferedAgain() {
  #expect(!StarterCity.shows(saveCount: 0, cached: true))
  #expect(!StarterCity.shows(saveCount: 2, cached: true))
}

@Test func aStarterSaveReusesTheOperationOfTheSameReelStillQueuedFromTheShareSheet() throws {
  let reel = try #require(URL(string: "https://www.instagram.com/reel/Da1LtsNRybN/"))
  let queued = [
    (link: "https://example.com/menu", operationID: "share:other"),
    (link: "https://www.instagram.com/reel/Da1LtsNRybN/?igsh=abc", operationID: "share:reel"),
  ]
  #expect(StarterCity.queuedOperation(for: reel, among: queued) == "share:reel")
  #expect(StarterCity.queuedOperation(for: reel, among: Array(queued.prefix(1))) == nil)
}

@Test func onboardingRemembersTheCityItsPreviewShowed() {
  #expect(StarterCity.previewed(nil) == "austin")
  #expect(StarterCity.previewed("lisbon") == "lisbon")
}

@Test func aSavedReelIsRecognisedWhateverItsLinkShape() throws {
  let reel = try #require(URL(string: "https://www.instagram.com/reel/Da1LtsNRybN/"))
  #expect(StarterCity.isSaved(reel, among: [nil, "https://instagram.com/reel/Da1LtsNRybN"]))
  #expect(StarterCity.isSaved(reel, among: ["https://www.instagram.com/reel/Da1LtsNRybN/?igsh=abc"]))
  #expect(StarterCity.isSaved(reel, among: ["https://m.instagram.com/reels/Da1LtsNRybN/"]))
  #expect(StarterCity.isSaved(reel, among: ["https://instagram.com/creator/reel/Da1LtsNRybN/?utm_source=ig"]))
  #expect(!StarterCity.isSaved(reel, among: ["https://www.instagram.com/reel/Other/"]))
  #expect(!StarterCity.isSaved(reel, among: ["https://example.com/reel/Da1LtsNRybN/"]))
}

@Test func theStoredCityPicksOnlyAKnownReel() {
  #expect(StarterCity.pick(["amsterdam", "austin"], stored: "austin") == "austin")
  #expect(StarterCity.pick(["amsterdam", "austin"], stored: "atlantis") == nil)
  #expect(StarterCity.pick(["amsterdam", "austin"], stored: nil) == nil)
}

@Test func aStarterSaveReusesTheOnboardingOperationOnlyForTheSameReel() throws {
  let reel = try #require(URL(string: "https://www.instagram.com/reel/Da1LtsNRybN/"))
  let same = OnboardingHandoff(cities: [], url: URL(string: "https://instagram.com/reel/Da1LtsNRybN/?igsh=x"),
    operation: "op-1", space: nil)
  let other = OnboardingHandoff(cities: [], url: URL(string: "https://www.instagram.com/reel/Other/"),
    operation: "op-2", space: nil)
  let cityOnly = OnboardingHandoff(cities: ["Austin"], url: nil, operation: "op-3", space: nil)
  #expect(StarterCity.pendingOperation(for: reel, handoff: try JSONEncoder().encode(same)) == "op-1")
  #expect(StarterCity.pendingOperation(for: reel, handoff: try JSONEncoder().encode(other)) == nil)
  #expect(StarterCity.pendingOperation(for: reel, handoff: try JSONEncoder().encode(cityOnly)) == nil)
  #expect(StarterCity.pendingOperation(for: reel, handoff: nil) == nil)
  #expect(StarterCity.pendingOperation(for: reel, handoff: Data("{}".utf8)) == nil)
}

@Test func reopeningAStarterReelBeforeTheLibraryUpdatesReusesTheSaveOperation() throws {
  let reel = try #require(URL(string: "https://www.instagram.com/reel/first/"))
  let reopened = try #require(URL(string: "https://instagram.com/p/first/?igsh=abc"))
  let other = try #require(URL(string: "https://www.instagram.com/reel/second/"))
  let operation = StarterCity.saveOperation(for: reel, owner: "one")
  #expect(StarterCity.saveOperation(for: reopened, owner: "one") == operation)
  #expect(StarterCity.saveOperation(for: other, owner: "one") != operation)
  #expect(StarterCity.saveOperation(for: reel, owner: "two") != operation)
  #expect((8...200).contains(operation.count))
}
