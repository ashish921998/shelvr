import Foundation
import Testing
@testable import ShelvrKit

private func trip(_ day: String, stay: String = "", starts: String = "") throws -> CityTrip {
  try JSONDecoder().decode(CityTrip.self, from: Data("""
    {"city":"Paris",\(stay)\(starts)"days":[[\(day)]],"unplanned":[]}
    """.utf8))
}

private let cafe = #"{"_id":"cafe","name":"Cafe","lat":48.8600,"lng":2.3400,"category":"Cafe"}"#
private let museum = #"{"_id":"museum","name":"Museum","lat":48.8610,"lng":2.3410,"category":"Museum"}"#
private let lunch = #"{"_id":"lunch","name":"Bistro","lat":48.8615,"lng":2.3415,"slot":"lunch"}"#
private let dinner = #"{"_id":"dinner","name":"Dinner","lat":48.8620,"lng":2.3420,"category":"Restaurant","slot":"dinner"}"#
private let versailles = #"{"_id":"versailles","name":"Versailles","lat":48.8049,"lng":2.1204,"category":"Castle"}"#

@Test func aDayRunsFromItsStartThroughEachStop() throws {
  let day = try trip([cafe, museum].joined(separator: ",")).timeline(for: 1)
  #expect(day.start == 9 * 60)
  #expect(day.stops.map(\.minutes) == [45, 120])
  #expect(day.stops[0].start == 9 * 60)
  #expect(day.stops[0].leg == nil)
  let walk = try #require(day.stops[1].leg)
  #expect(walk.mode == .walk)
  #expect(day.stops[1].start == 9 * 60 + 45 + walk.minutes)
  #expect(day.lateCount == 0)
}

@Test func aSavedStartAndLengthWin() throws {
  let set = #"{"_id":"cafe","name":"Cafe","lat":48.86,"lng":2.34,"category":"Cafe","minutes":20}"#
  let day = try trip(set, starts: #""dayStarts":["07:30"],"#).timeline(for: 1)
  #expect(day.start == 7 * 60 + 30)
  #expect(day.stops[0].start == 7 * 60 + 30)
  #expect(day.stops[0].minutes == 20)
  #expect(try trip(set, starts: #""dayStarts":[null],"#).timeline(for: 1).start == 9 * 60)
}

@Test func mealsAndSetTimesWaitForTheirHour() throws {
  let fixed = #"{"_id":"show","name":"Show","lat":48.8625,"lng":2.3425,"time":"16:00"}"#
  let day = try trip([cafe, lunch, fixed, dinner].joined(separator: ",")).timeline(for: 1)
  #expect(day.stops.map(\.start) == [9 * 60, 12 * 60, 16 * 60, 19 * 60])
  #expect(day.stops[1].minutes == 75)
  #expect(day.stops[0].wait == 0)
  #expect(day.stops[1].wait == 12 * 60 - day.stops[0].end - (day.stops[1].leg?.minutes ?? 0))
  #expect(day.stops[1].wait >= TripTimeline.shownWait)
}

@Test func aSetTimeTheDayReachesLateIsMarked() throws {
  let museum = #"{"_id":"museum","name":"Museum","lat":48.86,"lng":2.34,"category":"Museum","minutes":120}"#
  let early = #"{"_id":"tour","name":"Tour","lat":48.8605,"lng":2.3405,"time":"10:30"}"#
  let day = try trip([museum, early].joined(separator: ",")).timeline(for: 1)
  #expect(day.stops[1].missed)
  #expect(day.stops[1].start > 10 * 60 + 30)
  #expect(day.stops[1].wait == 0)
  #expect(day.stops[0].missed == false)
  let fixed = #"{"_id":"show","name":"Show","lat":48.8625,"lng":2.3425,"time":"16:00"}"#
  #expect(try trip([cafe, fixed].joined(separator: ",")).timeline(for: 1).stops[1].missed == false)
}

@Test func aSetTimeAfterMidnightBelongsToTheSameNight() throws {
  let bar = #"{"_id":"bar","name":"Bar","lat":48.86,"lng":2.34,"category":"Nightlife","time":"00:15"}"#
  let day = try trip(bar, starts: #""dayStarts":["21:00"],"#).timeline(for: 1)
  #expect(day.stops[0].start == 24 * 60 + 15)
  #expect(day.stops[0].missed == false)
  #expect(day.stops[0].late == false)
}

@Test func anEarlyMorningBookingStaysOnItsOwnDay() throws {
  let tour = #"{"_id":"tour","name":"Tour","lat":48.86,"lng":2.34,"time":"05:30"}"#
  let day = try trip(tour, starts: #""dayStarts":["06:00"],"#).timeline(for: 1)
  #expect(day.stops[0].start == 6 * 60)
  #expect(day.stops[0].missed)
  #expect(day.stops[0].wait == 0)
}

@Test func aSavedLengthOutsideThePresetsStaysPickable() {
  #expect(TripTimeline.durationChoices(keeping: 300).last == 300)
  #expect(TripTimeline.durationChoices(keeping: 5).first == 5)
  #expect(TripTimeline.durationChoices(keeping: 60) == TripTimeline.durationChoices)
  #expect(TripTimeline.durationChoices(keeping: nil) == TripTimeline.durationChoices)
}

@Test func aSavedStopLoadsItsOwnSaveInThePlaceSheet() throws {
  let saved = #"{"_id":"s","name":"Cafe","lat":48.86,"lng":2.34,"itemId":"item1"}"#
  let stops = try trip([saved, cafe].joined(separator: ",")).stops(on: 1)
  #expect(stops[0].mapPlace(in: "France").city == nil)
  #expect(stops[1].mapPlace(in: "Paris").city == "Paris")
}

@Test func farStopsDriveAndTheStayStartsTheDay() throws {
  let hotel = #""stay":{"name":"Hotel","lat":48.8600,"lng":2.3400},"#
  let day = try trip([versailles, cafe].joined(separator: ","), stay: hotel).timeline(for: 1)
  let out = try #require(day.stops[0].leg)
  #expect(out.mode == .drive)
  #expect(out.km > 20)
  #expect(day.stops[0].start == 9 * 60 + out.minutes)
  #expect(day.km > 40)
  #expect(try trip(cafe, stay: hotel).timeline(for: 1).stops[0].leg == nil)
}

@Test func aDayThatRunsPastLateEveningIsFlaggedNotWrapped() throws {
  let long = (0..<9).map { #"{"_id":"m\#($0)","name":"M","lat":48.86,"lng":2.34,"category":"AmusementPark"}"# }
  let day = try trip(long.joined(separator: ","), starts: #""dayStarts":["09:00"],"#).timeline(for: 1)
  #expect(day.lateCount > 0)
  #expect(day.stops.first?.late == false)
  #expect(TripTimeline.text(25 * 60 + 5) == "01:05")
  let bar = #"{"_id":"bar","name":"Bar","lat":48.86,"lng":2.34,"category":"Nightlife"}"#
  let night = try trip(bar, starts: #""dayStarts":["23:30"],"#).timeline(for: 1)
  #expect(night.lateCount == 0)
}

@Test func clockTextIsStrict() {
  #expect(TripTimeline.clock("08:05") == 8 * 60 + 5)
  #expect(TripTimeline.clock("8:05") == nil)
  #expect(TripTimeline.clock("24:00") == nil)
  #expect(TripTimeline.clock(nil) == nil)
}

@Test func aStartPickedBackBeforeTheTripCatchesUpIsStillSent() {
  var draft = TripStartDraft()
  draft.choose(600)
  #expect(draft.send() == 600)
  draft.settle(saved: 600, stored: 540)
  #expect(draft.shown(stored: 540) == 600)
  draft.choose(540)
  #expect(draft.send() == 540)
  draft.storedChanged(to: 600)
  #expect(draft.shown(stored: 600) == 540)
  draft.settle(saved: 540, stored: 600)
  #expect(draft.shown(stored: 600) == 540)
  draft.storedChanged(to: 540)
  #expect(draft.pending == nil)
  #expect(draft.shown(stored: 540) == 540)
}

@Test func aStaleTripUpdateBeforeTheDebounceKeepsTheNewPick() {
  var draft = TripStartDraft()
  draft.choose(600)
  _ = draft.send()
  draft.settle(saved: 600, stored: 540)
  draft.choose(540)
  draft.storedChanged(to: 600)
  #expect(draft.shown(stored: 600) == 540)
  #expect(draft.send() == 540)
}

@Test func aSavedStartIsShownUntilTheTripReportsIt() {
  var draft = TripStartDraft()
  draft.choose(600)
  _ = draft.send()
  draft.settle(saved: 600, stored: 540)
  draft.choose(540)
  draft.choose(600)
  #expect(draft.send() == nil)
  #expect(draft.shown(stored: 540) == 600)
  draft.storedChanged(to: 600)
  #expect(draft.pending == nil)
}

@Test func aSaveThatAlreadyShowsClearsThePick() {
  var draft = TripStartDraft()
  draft.choose(600)
  _ = draft.send()
  draft.settle(saved: 600, stored: 600)
  #expect(draft.pending == nil)
}

@Test func aFailedStartSaveShowsTheStoredStart() {
  var draft = TripStartDraft()
  draft.choose(600)
  _ = draft.send()
  draft.settle(saved: nil, stored: 540)
  #expect(draft.shown(stored: 540) == 540)
  #expect(draft.send() == nil)
}

@Test func aPickMadeDuringASaveIsSentAfterIt() {
  var draft = TripStartDraft()
  draft.choose(600)
  _ = draft.send()
  draft.choose(660)
  draft.settle(saved: 600, stored: 540)
  #expect(draft.shown(stored: 540) == 660)
  #expect(draft.send() == 660)
}

@Test func anOlderSaveReportedLateKeepsTheNewestStart() {
  var draft = TripStartDraft()
  draft.choose(600)
  #expect(draft.send() == 600)
  draft.choose(660)
  #expect(draft.send() == 660)
  draft.settle(saved: 660, stored: 540)
  draft.storedChanged(to: 600)
  #expect(draft.shown(stored: 600) == 660)
  draft.storedChanged(to: 660)
  #expect(draft.pending == nil)
}

@Test func aStartChangedElsewhereReplacesTheSavedOne() {
  var draft = TripStartDraft()
  draft.choose(600)
  _ = draft.send()
  draft.settle(saved: 600, stored: 540)
  draft.storedChanged(to: 720)
  #expect(draft.pending == nil)
  #expect(draft.shown(stored: 720) == 720)
}

private func timeRange(_ stop: String, starts: String, _ locale: String) throws -> String {
  let day = try trip(stop, starts: #""dayStarts":["\#(starts)"],"#).timeline(for: 1)
  return day.stops[0].timeRange(locale: Locale(identifier: locale))
    .replacingOccurrences(of: "\u{202F}", with: " ").replacingOccurrences(of: "\u{2009}", with: " ")
}

@Test func aStopShowsItsStartAndEndInTheClockOfItsLocale() throws {
  let museum = #"{"_id":"museum","name":"Museum","lat":48.86,"lng":2.34,"category":"Museum","minutes":90}"#
  #expect(try timeRange(museum, starts: "09:00", "en_GB") == "09:00 – 10:30")
  #expect(try timeRange(museum, starts: "09:00", "en_US") == "9:00 – 10:30 AM")
  #expect(try timeRange(museum, starts: "11:30", "en_US") == "11:30 AM – 1:00 PM")
}

@Test func aStopPastMidnightKeepsItsEndTime() throws {
  let bar = #"{"_id":"bar","name":"Bar","lat":48.86,"lng":2.34,"category":"Nightlife","minutes":60}"#
  #expect(try timeRange(bar, starts: "23:30", "en_GB") == "23:30 – 0:30")
  #expect(try timeRange(bar, starts: "23:30", "en_US") == "11:30 PM – 12:30 AM")
}

@Test(arguments: [
  ("en_US", ["350 ft", "2,050 ft", "0.5 mi", "1.3 mi", "7.7 mi", "79.8 mi"]),
  ("en_GB", ["110 yd", "680 yd", "0.5 mi", "1.3 mi", "7.7 mi", "79.8 mi"]),
  ("de_DE", ["100 m", "620 m", "810 m", "2,2 km", "12,3 km", "128,5 km"]),
  ("en_IN", ["100 m", "620 m", "810 m", "2.2 km", "12.3 km", "128.5 km"]),
  ("en_LR", ["100 m", "620 m", "810 m", "2.2 km", "12.3 km", "128.5 km"]),
  ("en_GB@measure=ussystem", ["110 yd", "680 yd", "0.5 mi", "1.3 mi", "7.7 mi", "79.8 mi"]),
])
func aShortDistanceIsARoundNumberAndALongOneKeepsADecimal(locale: String, shown: [String]) {
  let distances = [0.104, 0.6239, 0.81, 2.172, 12.346, 128.46].map {
    TripTimeline.distance($0, locale: Locale(identifier: locale)).replacingOccurrences(of: "\u{A0}", with: " ")
  }
  #expect(distances == shown)
}
