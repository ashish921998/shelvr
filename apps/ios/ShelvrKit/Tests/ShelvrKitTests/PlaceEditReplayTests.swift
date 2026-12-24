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
  edits(edited, to: original).replayed(onto: SavePlaces(version: "2", ready: true, places: latest)).places
}

private func edits(_ edited: [EditablePlace], to original: [EditablePlace] = opened) -> PlaceEdits {
  var edits = PlaceEdits(SavePlaces(version: "1", ready: true, places: original))
  edits.places = edited
  return edits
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

@Test func aReplacementKeepsItsPositionAfterAChangeToAnotherPlace() {
  #expect(replay([park, cafe, bakery], onto: [taco, cafe]) == [park, cafe])
}

private func alreadyHeld(_ edited: [EditablePlace], in latest: [EditablePlace]) -> Bool {
  edits(edited).isStored(in: SavePlaces(version: "2", ready: true, places: latest))
}

@Test func editsWhoseReplyWasLostAreAlreadyHeld() {
  let edited = [taco, park, bakery]
  let stored = [park, bakery, taco]
  #expect(alreadyHeld(edited, in: stored))
  #expect(replay(edited, onto: stored) == stored)
}

@Test(arguments: [
  place("Cafe", lat: 40, appleId: "other branch"), place("Cafe Downtown", lat: 30), place("Cafe", city: "Dallas"),
]) func aRemovalIsNotHeldWhileThePlaceStandsInAnotherForm(changed: EditablePlace) {
  #expect(!alreadyHeld([taco, bakery], in: [taco, changed, bakery]))
}

@Test func anUnsavedEditIsNotAlreadyHeld() {
  #expect(!alreadyHeld([taco, bakery], in: [taco, cafe, bakery, park]))
}

@Test func anAdditionTheSaveListsUnderAnotherCityIsNotAlreadyHeld() {
  let dallas = place("Cafe", city: "Dallas", lat: 30, appleId: "cafe")
  #expect(!alreadyHeld(opened + [dallas], in: [taco, cafe]))
}

@Test func aRemovalLeavesAnotherBranchChosenElsewhere() {
  let pinned = place("Cafe", lat: 1), otherBranch = place("Cafe", lat: 2, appleId: "two")
  #expect(replay([taco], onto: [otherBranch, taco], from: [pinned, taco]) == [otherBranch, taco])
}

@Test func aRemovalFollowsAPinThatGainedItsAppleId() {
  let pinned = place("Cafe", lat: 1)
  #expect(replay([taco], onto: [place("Café", lat: 1, appleId: "one"), taco], from: [pinned, taco]) == [taco])
}

@Test func aRemovalLeavesAChangedCopyOfANamesakeThePersonKept() {
  let label = place("Cafe"), kept = place("Cafe", lat: 2, appleId: "two")
  let changed = EditablePlace(name: "Cafe", city: "Austin", lat: 2, lng: 2, appleId: "two", category: "Bakery")
  #expect(replay([kept], onto: [changed, park], from: [label, kept]) == [changed, park])
}

@Test func theCityThePersonChoseSurvivesTheSamePlaceAddedElsewhere() {
  let dallas = place("Park", city: "Dallas", lat: 32, appleId: "park")
  #expect(replay(opened + [dallas], onto: opened + [park]) == opened + [dallas, park])
}

@Test func aReplacedPlaceStaysGoneAfterItWasPinnedToTheSameAppleId() {
  let label = place("Franklin BBQ"), chosen = place("Franklin Barbecue", lat: 33, appleId: "franklin")
  let pinned = place("Franklin BBQ", lat: 33, appleId: "franklin")
  #expect(replay([cafe, chosen], onto: [cafe, pinned], from: [cafe, label]) == [cafe, chosen])
}

@Test func anEditKeepsItsPositionAfterAKeptPlaceWasPinned() {
  let pinned = place("Taco Bar", lat: 33, appleId: "taco")
  #expect(replay([taco, park], onto: [pinned, bakery], from: [taco, bakery]) == [pinned, park])
}

@Test func anAdditionFollowsTheExactRowWhenOnePlaceIsListedUnderTwoCities() {
  let dallas = place("Park", city: "Dallas", lat: 32, appleId: "park"), zoo = place("Zoo", lat: 34, appleId: "zoo")
  #expect(replay([park, bakery, dallas, zoo], onto: [park, bakery, dallas, cafe], from: [park, bakery, dallas]) == [park, bakery, dallas, zoo, cafe])
}
