import Testing
@testable import ShelvrInbox
@testable import ShelvrKit

@Test func anUndoStaysWhileVoiceOverOrSwitchControlRuns() {
  #expect(UndoWindow.expiry(after: 10, voiceOver: false, switchControl: false) == .seconds(10))
  #expect(UndoWindow.expiry(after: 6, voiceOver: true, switchControl: false) == nil)
  #expect(UndoWindow.expiry(after: 6, voiceOver: false, switchControl: true) == nil)
}

@Test func anUndoAnnouncementSaysWhatChangedAndThatItCanBeUndone() {
  let copy = Copy(locale: "en", messages: ["common.undo": "Undo"])
  #expect(UndoWindow.announcement("Removed Uba", copy: copy) == "Removed Uba, Undo")
}

@Test func aTripUndoEndsOnceItsStopLeavesTheDayItLandedOn() {
  var placement = TripUndoPlacement(day: 2, from: 1)
  let beforeLanding = placement.keeps(1)
  #expect(!placement.shows(1))
  let landing = placement.keeps(2)
  let leaving = placement.keeps(3)
  #expect(beforeLanding && landing && !leaving)
  #expect(placement.shows(2) && !placement.shows(3))

  var landed = TripUndoPlacement(day: 2, from: 1)
  let arrived = landed.keeps(2)
  let gone = landed.keeps(nil)
  #expect(arrived && !gone)
}

@Test func aTripUndoEndsWhenItsStopTurnsUpOnAThirdDayBeforeLanding() {
  var placement = TripUndoPlacement(day: 2, from: 1)
  let loading = placement.keeps(nil)
  let elsewhere = placement.keeps(3)
  #expect(loading && !elsewhere)
}

@Test func aTripUndoWaitsOnTheShownDayWhenAnotherDeviceMovedTheStopFirst() {
  var placement = TripUndoPlacement(day: 2, from: 3, shown: 1)
  let stale = placement.keeps(1)
  #expect(!placement.shows(1))
  let landing = placement.keeps(2)
  let leaving = placement.keeps(1)
  #expect(stale && landing && !leaving)
}

@Test func aSameDayUndoOnAStaleScreenWaitsForTheServerBeforeLanding() {
  var stale = TripUndoPlacement(day: 1, from: 3, shown: 1)
  let offered = stale.offered(1)
  let installed = stale.keeps(1)
  let otherDevice = stale.keeps(3)
  let landing = stale.keeps(1)
  let leaving = stale.keeps(3)
  #expect(offered && installed && otherDevice && landing && !leaving)

  var current = TripUndoPlacement(day: 1, from: 1, shown: 1)
  let reordered = current.offered(1)
  let installedCurrent = current.keeps(1)
  let removedElsewhere = current.keeps(nil)
  #expect(reordered && installedCurrent && !removedElsewhere)
}
