import Testing
@testable import ShelvrKit

private func place(_ name: String, city: String? = "Austin", lat: Double? = nil, appleId: String? = nil) -> EditablePlace {
  EditablePlace(name: name, city: city, lat: lat, lng: lat, appleId: appleId, category: nil)
}

private let taco = place("Taco Bar")
private let cafe = place("Cafe", lat: 30, appleId: "cafe")
private let bakery = place("Bakery", lat: 31, appleId: "bakery")
private let park = place("Park", lat: 32, appleId: "park")
private let opened = [taco, cafe, bakery]

private func replay(_ edited: [EditablePlace], onto latest: [EditablePlace], from original: [EditablePlace] = opened) -> [EditablePlace] {
  SavePlaces(version: "2", ready: true, places: latest).replaying(edited, madeTo: original)
}

@Test func aRemovalKeepsWhatChangedElsewhereInItsOrder() {
  let pinned = place("Taco Bar", lat: 33, appleId: "taco")
  #expect(replay([taco, bakery], onto: [pinned, cafe, bakery, park]) == [pinned, bakery, park])
}

@Test func aPlaceRemovedElsewhereStaysRemoved() {
  #expect(replay([taco, cafe, bakery, park], onto: [taco, bakery]) == [taco, bakery, park])
}

@Test func aRemovalFollowsAPlaceThatWasPinnedMeanwhile() {
  #expect(replay([cafe, bakery], onto: [place("taco bar", lat: 33, appleId: "taco"), cafe, bakery]) == [cafe, bakery])
}

@Test func aRemovalLeavesANamesakeThePersonKept() {
  let first = place("Cafe", lat: 1, appleId: "one"), second = place("Cafe", lat: 2, appleId: "two")
  #expect(replay([second], onto: [second, park], from: [first, second]) == [second, park])
  #expect(replay([cafe], onto: [cafe, place("Taco Bar", city: "Dallas")], from: [taco, cafe]) == [cafe, place("Taco Bar", city: "Dallas")])
}

@Test func aReplacementSurvivesAChangeToAnotherPlace() {
  #expect(replay([park, cafe, bakery], onto: [taco, cafe]) == [cafe, park])
}

@Test func editsTheServerAlreadyHoldsChangeNothing() {
  let latest = [cafe, park, place("Bakery")]
  #expect(replay([park, cafe, place("Bakery")], onto: latest, from: [taco, cafe, place("Bakery")]) == latest)
}
