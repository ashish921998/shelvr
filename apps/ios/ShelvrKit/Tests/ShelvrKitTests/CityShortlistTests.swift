import Foundation
import Testing
@testable import ShelvrKit

struct CityShortlistTests {
  let places = (0..<8).map { CityPlace(itemID: String($0), name: "Place \($0)", lat: 0, lng: 0) }

  @Test func newShortlistsStartWithThreeDistinctChoicesAndStopAtFive() {
    var list = CityShortlist(index: CityVoteIndex([places[0]] + places), votes: nil)
    #expect(list.picks == Array(places.prefix(3)))
    for place in places.dropFirst(3) { list.toggle(place) }
    #expect(list.picks == Array(places.prefix(5)))
    list.toggle(places[1])
    list.toggle(places[6])
    #expect(list.picks.count == 5)
    #expect(list.picks.last == places[6])
  }

  @Test func shuffleChangesTheSetAndSoloNeverRepeatsImmediately() throws {
    var list = CityShortlist(index: CityVoteIndex(places), votes: nil)
    for _ in 0..<20 {
      let before = Set(list.picks)
      list.shuffle()
      #expect(Set(list.picks) != before)
      #expect(Set(list.picks).count == 3)
      #expect(Array(list.places.prefix(3)) == list.picks)
      #expect(Set(list.places) == Set(places))
      let first = try #require(list.pick())
      let second = try #require(list.pick(excluding: first))
      #expect(first != second)
      #expect(list.picks.contains(first) && list.picks.contains(second))
    }
  }

  @Test func onePlaceAndEmptySelectionsAreSafe() {
    var list = CityShortlist(index: CityVoteIndex([places[0]]), votes: nil)
    #expect(!list.canShuffle)
    #expect(list.pick() == places[0])
    list.toggle(places[0])
    list.toggle(places[1])
    #expect(list.pick() == nil)
  }

  @Test func soloCanPickBeforeVotesArriveAndKeepManualChoices() throws {
    let index = CityVoteIndex(places)
    var list = CityShortlist(index: index, votes: nil)
    list.toggle(places[0])
    let picked = try #require(list.pick())
    #expect(list.picks.contains(picked))
    let link = CityVotes(token: "example", voters: 1, expiresAt: 1000, places: [
      .init(key: "p0", name: places[0].name, itemId: places[0].itemID, picks: 1, passes: 0)
    ])
    list.restore(link, now: Date(timeIntervalSince1970: 0))
    #expect(!link.sameSelection(list.picks, among: index))
    #expect(list.picks == [places[1], places[2]])
  }

  @Test func largeCityRestoresOnePinPerBallotEntry() {
    let many = (0..<600).map { CityPlace(itemID: String($0), name: "Stop \($0)", lat: 0, lng: 0) }
    let branch = CityPlace(itemID: "1", name: "Stop 1", lat: 1, lng: 1)
    let index = CityVoteIndex(many + [branch])
    let votes = CityVotes(token: "example", voters: 2, expiresAt: 1000, places: [
      .init(key: "p0", name: "Stop 1", itemId: "1", picks: 2, passes: 0),
      .init(key: "p1", name: "Stop 599", itemId: "599", picks: 2, passes: 0)
    ])
    let list = CityShortlist(index: index, votes: votes, now: Date(timeIntervalSince1970: 0))
    #expect(list.picks == [many[1], many[599]])
    #expect(list.places.count == 601)
    #expect(votes.sameSelection([many[599], branch], among: index))
    #expect(votes.sameSelection(list.picks, among: index))
    #expect(!list.hasVoteConflict)
  }

  @Test func reopeningAnAmbiguousBallotRestoresOneChoiceWithoutGuessingItsPhoto() {
    let cafe = CityPlace(itemID: "guide", name: "Café", lat: 1, lng: 1)
    let branch = CityPlace(itemID: "guide", name: "Cafe", lat: 2, lng: 2)
    let index = CityVoteIndex([cafe, branch])
    let votes = CityVotes(token: "example", voters: 2, expiresAt: 1000, places: [
      .init(key: "p0", name: "Cafe", itemId: "guide", picks: 2, passes: 0)
    ])
    var list = CityShortlist(index: index, votes: nil)
    #expect(list.hasVoteConflict)
    list.toggle(cafe)
    #expect(votes.sameSelection(list.picks, among: index))
    let reopened = CityShortlist(index: index, votes: votes, now: Date(timeIntervalSince1970: 0))
    #expect(reopened.picks == [branch])
    #expect(reopened.places.count == 2)
    #expect(!reopened.hasVoteConflict)
    #expect(votes.sameSelection(reopened.picks, among: index))
    #expect(index.pin(for: votes.places[0]) == nil)
  }

  @Test func delayedBallotsReplaceOnlyUntouchedSuggestions() {
    let now = Date(timeIntervalSince1970: 0)
    let votes = CityVotes(token: "example", voters: 2, expiresAt: 1000, places: [
      .init(key: "p0", name: places[6].name, itemId: places[6].itemID, picks: 2, passes: 0)
    ])
    var list = CityShortlist(index: CityVoteIndex(places), votes: nil)
    var shuffled = list
    shuffled.shuffle()
    let manual = shuffled.picks
    list.restore(votes, now: now)
    shuffled.restore(votes, now: now)
    #expect(list.picks == [places[6]])
    #expect(shuffled.picks == manual)
  }

  @Test func metadataRefreshKeepsTheChosenBranchAndUsesItsLatestValues() {
    let cafe = CityPlace(itemID: "guide", name: "Cafe", lat: 1, lng: 1)
    let other = CityPlace(itemID: "guide", name: "Cafe", lat: 2, lng: 2)
    var enriched = cafe
    enriched.appleID = "a"
    enriched.category = "Cafe"
    var list = CityShortlist(index: CityVoteIndex([cafe, other]), votes: nil)
    list.toggle(other)
    list.updatePlaces(CityVoteIndex([other, enriched]), votes: nil)
    #expect(list.picks == [enriched])
    list.updatePlaces(CityVoteIndex([other, cafe]), votes: nil)
    #expect(list.picks == [cafe])
    list.updatePlaces(CityVoteIndex([other]), votes: nil)
    #expect(list.picks.isEmpty)
  }

  @Test func aNewSaveCanRepresentTheSameSelectedVenue() {
    let old = CityPlace(itemID: "old", name: "Cafe", lat: 1, lng: 1, appleID: "a")
    let current = CityPlace(itemID: "new", name: "Cafe", lat: 1, lng: 1, appleID: "a")
    let other = CityPlace(itemID: "old", name: "Cafe", lat: 1, lng: 1, appleID: "b")
    var list = CityShortlist(index: CityVoteIndex([old, places[0]]), votes: nil)
    list.toggle(places[0])
    let live = CityVoteIndex([other, current])
    list.updatePlaces(live, votes: nil)
    #expect(list.picks == [current])
    #expect(live.refreshedPin(for: old) == current)
  }

  @Test func restoringLateEntriesKeepsAnAppleMatchedReplacementAcrossRefreshes() {
    let original = CityPlace(itemID: "old", name: "Cafe", lat: 1, lng: 1, appleID: "a")
    let current = CityPlace(itemID: "new", name: "Cafe", lat: 1, lng: 1, appleID: "a")
    let votes = CityVotes(token: "example", voters: 1, expiresAt: Date.distantFuture.timeIntervalSince1970 * 1000, places: [
      .init(key: "p0", name: original.name, itemId: original.itemID, picks: 1, passes: 0),
      .init(key: "p1", name: places[0].name, itemId: places[0].itemID, picks: 1, passes: 0)
    ])
    var list = CityShortlist(index: CityVoteIndex([original]), votes: votes)
    list.updatePlaces(CityVoteIndex([current, places[0]]), votes: votes)
    #expect(list.picks == [current, places[0]])
    list.updatePlaces(CityVoteIndex([current, places[0], places[1]]), votes: votes)
    #expect(list.picks == [current, places[0]])
    #expect(!votes.sameSelection(list.picks, among: list.index))
    list.updatePlaces(CityVoteIndex([places[0]]), votes: votes)
    #expect(list.picks == [places[0]])
  }

  @Test func editedPicksStayUniqueWhenMetadataMergesTwoVenues() throws {
    let data = Data("""
      [{"_id":"guide","_creationTime":0,"status":"ready","placePins":[
        {"name":"Cafe","appleId":"a","lat":1,"lng":1},{"name":"Coffee","appleId":"a","lat":1,"lng":1}]}]
      """.utf8)
    let live = CityVoteIndex(saves: try JSONDecoder().decode([LibrarySave].self, from: data))
    let cached = ["Cafe", "Coffee"].map { CityPlace(itemID: "guide", name: $0, lat: 1, lng: 1) }
    var list = CityShortlist(index: CityVoteIndex(cached + [places[0]]), votes: nil)
    list.toggle(places[0])
    list.updatePlaces(live, votes: nil)
    #expect(live.pins.count == 1)
    #expect(list.picks == live.pins)
    #expect(list.places == live.pins)
    #expect(!list.hasVoteConflict)
  }

  @Test func lateSavesCompleteOnlyAnUntouchedBallot() {
    let votes = CityVotes(token: "example", voters: 1, expiresAt: Date.distantFuture.timeIntervalSince1970 * 1000, places: [
      .init(key: "p0", name: places[0].name, itemId: places[0].itemID, picks: 1, passes: 0),
      .init(key: "p1", name: places[6].name, itemId: places[6].itemID, picks: 1, passes: 0)
    ])
    let cached = CityVoteIndex(Array(places.prefix(4)))
    var list = CityShortlist(index: cached, votes: votes)
    #expect(list.picks == [places[0]])
    var edited = list
    edited.toggle(places[2])
    let live = CityVoteIndex(places)
    list.updatePlaces(live, votes: votes)
    edited.updatePlaces(live, votes: votes)
    #expect(list.picks == [places[0], places[6]])
    #expect(votes.sameSelection(list.picks, among: live))
    #expect(edited.picks == [places[0], places[2]])
  }

  @Test func aDeletedBallotPlaceDoesNotSwitchToANamesakeFromAnotherSave() {
    let first = CityPlace(itemID: "first", name: "Cafe", lat: 1, lng: 1)
    let other = CityPlace(itemID: "other", name: "Cafe", lat: 2, lng: 2)
    let votes = CityVotes(token: "example", voters: 1, expiresAt: Date.distantFuture.timeIntervalSince1970 * 1000, places: [
      .init(key: "p0", name: first.name, itemId: first.itemID, picks: 1, passes: 0)
    ])
    var list = CityShortlist(index: CityVoteIndex([first, other]), votes: votes)
    #expect(list.picks == [first])
    let live = CityVoteIndex([other])
    list.updatePlaces(live, votes: votes)
    #expect(list.picks.isEmpty)
    #expect(!votes.sameSelection([other], among: live))
  }

  @Test func deletedSavesLeaveTheOpenShortlistWithoutReplacingManualPicks() {
    var list = CityShortlist(index: CityVoteIndex(places), votes: nil)
    list.toggle(places[5])
    list.updatePlaces(CityVoteIndex(Array(places.dropFirst(2))), votes: nil)
    #expect(list.picks == [places[2], places[5]])
    #expect(Set(list.places) == Set(places.dropFirst(2)))
    #expect(list.index.pins == Array(places.dropFirst(2)))
    list.updatePlaces(CityVoteIndex([places[7]]), votes: nil)
    #expect(list.places == [places[7]])
    #expect(list.picks.isEmpty)
    #expect(list.pick() == nil)
  }

  @Test func restoredBallotsKeepTheirSelectionUntilExpiry() throws {
    let data = Data("""
      {"token":"sample","voters":1,"expiresAt":1000,"places":[
        {"key":"p0","name":"Place 6","itemId":"6","picks":1,"passes":0}]}
      """.utf8)
    let votes = try JSONDecoder().decode(CityVotes.self, from: data)
    let active = CityShortlist(index: CityVoteIndex(places), votes: votes, now: Date(timeIntervalSince1970: 0))
    #expect(active.picks == [places[6]])
    #expect(active.places.first == places[6])
    let expired = CityShortlist(index: CityVoteIndex(places), votes: votes, now: Date(timeIntervalSince1970: 1))
    #expect(expired.picks == Array(places.prefix(3)))
  }
}
