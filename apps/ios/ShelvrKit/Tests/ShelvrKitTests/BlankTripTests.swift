import Foundation
import Testing
@testable import ShelvrKit

@Test func countryChoicesMatchTheBackendAndDatesAreInclusiveAcrossClockChanges() throws {
  let url = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../../../backend/convex/model/tripCountries.json")
  let supported = try JSONDecoder().decode([String: String].self, from: Data(contentsOf: url))
  #expect(Set(BlankTrip.countryCodes) == Set(supported.keys))
  var calendar = Calendar(identifier: .gregorian)
  calendar.timeZone = try #require(TimeZone(identifier: "America/New_York"))
  let start = try #require(calendar.date(from: .init(year: 2026, month: 10, day: 31)))
  let end = try #require(calendar.date(from: .init(year: 2026, month: 11, day: 2)))
  #expect(BlankTrip.dayCount(start: start, end: end, calendar: calendar) == 3)
}

@Test func limitingTripNamesPreservesWholeCharacters() {
  let prefix = String(repeating: "a", count: 79)
  #expect(BlankTrip.limitedName(prefix + "😀") == prefix)
  #expect(BlankTrip.limitedName(String(repeating: "a", count: 78) + "😀").utf16.count == 80)
}

@Test func startDateKeysRoundTripAcrossClockChangesAndRejectNonDays() throws {
  for zone in ["America/New_York", "America/Havana", "Pacific/Kiritimati", "Pacific/Pago_Pago", "Asia/Kolkata"] {
    let timeZone = try #require(TimeZone(identifier: zone))
    for key in ["2026-03-08", "2026-03-29", "2026-10-25", "2026-11-01", "2028-02-29", "2026-12-31"] {
      let day = try #require(BlankTrip.day(fromKey: key, timeZone: timeZone))
      #expect(BlankTrip.dateKey(day, timeZone: timeZone) == key)
    }
  }
  for key in ["2026-02-30", "2026-9-01", "2026-09-1", " 2026-09-01", "2026-09-01 ", "", "2026-13-01", "abcd-ef-gh"] {
    #expect(BlankTrip.day(fromKey: key) == nil)
  }
}
