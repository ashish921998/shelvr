import Foundation
import Testing
@testable import ShelvrKit

struct CityShortlistTests {
  let places = (0..<8).map { CityPlace(itemID: String($0), name: "Place \($0)", lat: 0, lng: 0) }

  @Test func newShortlistsStartWithThreeDistinctChoicesAndStopAtFive() {
    var list = CityShortlist(places: [places[0]] + places, votes: nil)
    #expect(list.picks == Array(places.prefix(3)))
    for place in places.dropFirst(3) { list.toggle(place) }
    #expect(list.picks == Array(places.prefix(5)))
    list.toggle(places[1])
    list.toggle(places[6])
    #expect(list.picks.count == 5)
    #expect(list.picks.last == places[6])
  }

  @Test func shuffleChangesTheSetAndSoloNeverRepeatsImmediately() throws {
    var list = CityShortlist(places: places, votes: nil)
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
    var list = CityShortlist(places: [places[0]], votes: nil)
    #expect(!list.canShuffle)
    #expect(list.pick() == places[0])
    list.toggle(places[0])
    list.toggle(places[1])
    #expect(list.pick() == nil)
  }

  @Test func restoredBallotsKeepTheirSelectionUntilExpiry() throws {
    let data = Data("""
      {"token":"sample","voters":1,"expiresAt":1000,"places":[
        {"key":"p0","name":"Place 6","itemId":"6","picks":1,"passes":0}]}
      """.utf8)
    let votes = try JSONDecoder().decode(CityVotes.self, from: data)
    let active = CityShortlist(places: places, votes: votes, now: Date(timeIntervalSince1970: 0))
    #expect(active.picks == [places[6]])
    #expect(active.places.first == places[6])
    let expired = CityShortlist(places: places, votes: votes, now: Date(timeIntervalSince1970: 1))
    #expect(expired.picks == Array(places.prefix(3)))
  }
}
