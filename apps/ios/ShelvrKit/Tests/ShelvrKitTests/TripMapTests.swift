import Foundation
import Testing
@testable import ShelvrKit

private func sample(stay: String = #""stay":{"name":"Hotel","lat":38.71,"lng":-9.14},"#) throws -> CityTrip {
  try JSONDecoder().decode(CityTrip.self, from: Data("""
    {"city":"Lisbon",\(stay)"days":[
      [{"_id":"a","name":"A","lat":38.70,"lng":-9.13},{"_id":"b","name":"B","lat":38.72,"lng":-9.15}],
      [],
      [{"_id":"far","name":"Sintra","lat":38.80,"lng":-9.38}],
      [{"_id":"porto","name":"Porto","lat":41.15,"lng":-8.61}]
    ],"unplanned":[{"_id":"u","name":"U","lat":38.69,"lng":-9.2}]}
    """.utf8))
}

@Test func pinsAreNumberedWithinTheirDay() throws {
  let trip = try sample()
  #expect(trip.pins(for: .day(1)).map { "\($0.id)\($0.day)\($0.number)" } == ["a11", "b12"])
  #expect(trip.pins(for: .all).map { "\($0.id)\($0.day)\($0.number)" } == ["a11", "b12", "far31", "porto41", "u01"])
  #expect(trip.pins(for: .unplanned).map { "\($0.id)\($0.day)" } == ["u0"])
  #expect(trip.pins(for: .day(9)).isEmpty)
}

@Test func aStopIsFoundOnItsDay() throws {
  let trip = try sample()
  #expect(trip.day(of: "b") == 1)
  #expect(trip.day(of: "porto") == 4)
  #expect(trip.day(of: "u") == 0)
  #expect(trip.day(of: "gone") == nil)
}

@Test func theHotelIsFramedOnlyNearTheDay() throws {
  let trip = try sample()
  let hotel = TripPoint(lat: 38.71, lng: -9.14)
  #expect(trip.stayPoint == hotel)
  #expect(trip.framed(for: .day(1)).last == hotel)
  #expect(trip.framed(for: .day(3)) == [TripPoint(lat: 38.80, lng: -9.38)])
  #expect(trip.framed(for: .day(4)) == [TripPoint(lat: 41.15, lng: -8.61)])
  #expect(trip.framed(for: .day(2)) == [hotel])
  #expect(trip.framed(for: .all).count == 6)
}

@Test func anEmptyDayWithoutAHotelFramesTheWholeTrip() throws {
  let trip = try sample(stay: #""stay":{"name":"Hotel"},"#)
  #expect(trip.stayPoint == nil)
  #expect(trip.framed(for: .day(2)).count == 5)
  #expect(trip.framed(for: .day(1)).count == 2)
}

@Test func aFocusThatNoLongerExistsFallsBack() throws {
  let trip = try sample()
  #expect(trip.valid(.day(2)) == .day(2))
  #expect(trip.valid(.day(7)) == .day(4))
  #expect(trip.valid(.unplanned) == .unplanned)
  let empty = try JSONDecoder().decode(CityTrip.self, from: Data(#"{"city":"Lisbon","days":[],"unplanned":[]}"#.utf8))
  #expect(empty.valid(.day(1)) == .all)
  #expect(empty.valid(.unplanned) == .all)
}

@Test func theFrameKeyChangesOnlyWhenTheFocusedStopsChange() throws {
  let before = try sample()
  let reordered = try JSONDecoder().decode(CityTrip.self, from: Data("""
    {"city":"Lisbon","stay":{"name":"Hotel","lat":38.71,"lng":-9.14},"days":[
      [{"_id":"b","name":"B","lat":38.72,"lng":-9.15},{"_id":"a","name":"A","lat":38.70,"lng":-9.13}],
      [],[],[]
    ],"unplanned":[]}
    """.utf8))
  #expect(before.frameKey(for: .day(1)) == reordered.frameKey(for: .day(1)))
  #expect(before.frameKey(for: .all) != reordered.frameKey(for: .all))
  #expect(before.frameKey(for: .unplanned).stops == ["u"])
  #expect(reordered.frameKey(for: .unplanned).stops == ["a", "b"])
}

@Test func theFrameKeyChangesWhenTheFocusFallsBackToAllDays() throws {
  let trip = { (json: String) in try JSONDecoder().decode(CityTrip.self, from: Data(json.utf8)) }
  let before = try trip(#"{"city":"Lisbon","days":[[]],"unplanned":[{"_id":"u","name":"U","lat":38.7,"lng":-9.1}]}"#)
  let after = try trip(#"{"city":"Lisbon","days":[[{"_id":"u","name":"U","lat":38.7,"lng":-9.1}]],"unplanned":[]}"#)
  #expect(before.frameKey(for: .unplanned).stops == after.frameKey(for: .unplanned).stops)
  #expect(before.frameKey(for: .unplanned) != after.frameKey(for: .unplanned))
}

@Test func routesJoinEachDaysStopsInOrderAndSkipUnplannedAndSingleStops() throws {
  let trip = try sample()
  let first = [TripPoint(lat: 38.70, lng: -9.13), TripPoint(lat: 38.72, lng: -9.15)]
  #expect(trip.routes(for: .all) == [TripRoute(day: 1, points: first)])
  #expect(trip.routes(for: .day(1)).map(\.day) == [1])
  #expect(trip.routes(for: .day(3)).isEmpty)
  #expect(trip.routes(for: .unplanned).isEmpty)
  #expect(trip.placeCount == 4)
}

@Test func onlyADatedTripNamesTheDateOfEachDay() throws {
  let undated = try sample()
  #expect(undated.date(ofDay: 1) == nil)
  let dated = try JSONDecoder().decode(CityTrip.self, from: Data("""
    {"city":"Lisbon","startDate":"2027-03-30","days":[[],[],[]],"unplanned":[]}
    """.utf8))
  #expect(dated.date(ofDay: 1)?.key == "2027-03-30")
  #expect(dated.date(ofDay: 3)?.key == "2027-04-01")
  #expect(dated.date(ofDay: 0) == nil)
}

@Test func theFrameKeyChangesWhenTheStayMoves() throws {
  let hotel = try sample()
  let moved = try sample(stay: #""stay":{"name":"Other","lat":38.75,"lng":-9.10},"#)
  let none = try sample(stay: "")
  #expect(hotel.frameKey(for: .day(1)) != moved.frameKey(for: .day(1)))
  #expect(hotel.frameKey(for: .day(1)) != none.frameKey(for: .day(1)))
  #expect(hotel.frameKey(for: .day(1)) == (try sample()).frameKey(for: .day(1)))
}
