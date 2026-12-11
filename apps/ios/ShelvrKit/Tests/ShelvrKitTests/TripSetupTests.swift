import Foundation
import Testing
@testable import ShelvrKit

@Test func aNewTripAsksWhereWhenHowAndStayInOrder() {
  var setup = TripSetup(city: "")
  #expect(setup.steps == [.place, .when, .how, .stay])
  #expect(setup.step == .place)
  #expect(setup.canContinue == false)
  #expect(setup.advance() == false)

  setup.chooseCity("Lisbon", country: "PT")
  #expect(setup.steps == [.place, .when, .how, .stay])
  #expect(setup.start == .build)
  #expect(setup.advance() == true)
  #expect(setup.step == .when)
  #expect(setup.timing == .days(3))
  setup.timing = nil
  #expect(setup.canContinue == false)

  setup.timing = .days(4)
  #expect(setup.advance() == true)
  #expect(setup.step == .how)
  #expect(setup.advance() == true)
  #expect(setup.step == .stay)
  #expect(setup.isLast)
  #expect(setup.advance() == false)

  #expect(setup.answered == [.place, .when, .how])
  #expect(setup.revisit(.stay) == false)
  #expect(setup.revisit(.when) == true)
  #expect(setup.step == .when)
  #expect(setup.answered == [.place])
  #expect(setup.goBack() == true)
  #expect(setup.step == .place)
  #expect(setup.goBack() == false)
}

@Test func aKnownCitySkipsTheWhereStep() {
  var setup = TripSetup(city: "  Lisbon ", countries: ["PT"])
  #expect(setup.city == "Lisbon")
  #expect(setup.steps == [.when, .how, .stay])
  #expect(setup.step == .when)
  #expect(setup.goBack() == false)
}

@Test func aSharedListTripCanOnlyBeBuiltFromTheList() {
  var setup = TripSetup(city: "Lisbon", listID: "list1")
  setup.timing = .days(3)
  setup.advance()
  #expect(setup.step == .how)
  #expect(setup.canStartBlank == false)
  setup.start = .blank
  #expect(setup.canContinue == false)
  setup.start = .build
  #expect(setup.canContinue)
}

@Test func aCountryOnlyTripStartsBlankAndSkipsHow() {
  var setup = TripSetup(city: "")
  setup.chooseCity("Lisbon", country: "PT")
  setup.chooseCountries(["PT", "ES"], keepingCity: false)
  #expect(setup.city.isEmpty)
  #expect(setup.countries == ["PT", "ES"])
  #expect(setup.start == .blank)
  #expect(setup.canBuild == false)
  #expect(setup.steps == [.place, .when, .stay])
  #expect(setup.canContinue)
}

@Test func namingTheCountryOfACityKeepsTheCity() {
  var setup = TripSetup(city: "Porto")
  setup.chooseCountries(["PT"], keepingCity: true)
  #expect(setup.city == "Porto")
  #expect(setup.start == .build)
}

@Test func buildingNeedsAtLeastOneInterestAndKeepsTheirOrder() {
  var setup = TripSetup(city: "Lisbon", countries: ["PT"])
  setup.timing = .days(2)
  setup.advance()
  for interest in ["food", "coffee"] { setup.toggle(interest) }
  #expect(setup.interests == ["sights"])
  setup.toggle("sights")
  #expect(setup.interests == ["sights"])
  setup.toggle("shopping")
  setup.toggle("drinks")
  setup.toggle("nightlife")
  #expect(setup.orderedInterests == ["drinks", "sights", "shopping"])
  #expect(setup.canContinue)
}

@Test func tripLengthComesFromDatesOrDaysWithinFifteenDays() throws {
  var calendar = Calendar(identifier: .gregorian)
  calendar.timeZone = try #require(TimeZone(identifier: "Europe/Lisbon"))
  let start = try #require(calendar.date(from: .init(year: 2027, month: 3, day: 12)))
  let end = try #require(calendar.date(from: .init(year: 2027, month: 3, day: 15)))
  var setup = TripSetup(city: "Lisbon")
  setup.timing = .dates(start: start, end: end)
  #expect(setup.dayCount == 4)
  #expect(setup.startDate == start)
  setup.timing = .days(16)
  #expect(setup.canContinue == false)
  setup.timing = .days(15)
  #expect(setup.canContinue)
  #expect(setup.startDate == nil)

  let late = try #require(calendar.date(from: .init(year: 2027, month: 4, day: 30)))
  let last = TripSetup.clampedEnd(start: start, end: late, calendar: calendar)
  #expect(BlankTrip.dayCount(start: start, end: last, calendar: calendar) == 15)
  #expect(TripSetup.clampedEnd(start: end, end: start, calendar: calendar) == end)
}

@Test func catalogCitiesKnowTheirCountry() {
  #expect(TripSetup.knownCountry("lisboa") == "PT")
  #expect(TripSetup.knownCountry(" Montreal ") == "CA")
  #expect(TripSetup.knownCountry("Montréal") == "CA")
  #expect(TripSetup.knownCountry("Atlantis") == nil)
}

@Test func aSearchLabelNamesTheCountryOfItsCity() {
  #expect(TripSetup.country(inLabel: "Porto, Portugal", locale: "en") == "PT")
  #expect(TripSetup.country(inLabel: "Austin, TX, United States", locale: "fr") == "US")
  #expect(TripSetup.country(inLabel: "Lyon, France", locale: "de") == "FR")
  #expect(TripSetup.country(inLabel: "München, Deutschland", locale: "de") == "DE")
  #expect(TripSetup.country(inLabel: "Portugal", locale: "en") == nil)
  #expect(TripSetup.country(inLabel: "Atlantis, Lost", locale: "en") == nil)
}

@Test func aCityWithoutSavesStartsBlankUnlessItIsAList() {
  var setup = TripSetup(city: "Kyoto", listID: nil, countries: ["JP"])
  setup.startBlankWithoutSaves()
  #expect(setup.start == .blank)
  var answered = TripSetup(city: "Kyoto", listID: nil, countries: ["JP"])
  answered.advance()
  answered.advance()
  #expect(answered.step == .stay)
  answered.startBlankWithoutSaves()
  #expect(answered.start == .build)
  let revisited = answered.revisit(.when)
  #expect(revisited)
  answered.startBlankWithoutSaves()
  #expect(answered.start == .build)
  answered.chooseCity("Osaka", country: "JP")
  answered.startBlankWithoutSaves()
  #expect(answered.start == .blank)
  var list = TripSetup(city: "Kyoto", listID: "list", countries: ["JP"])
  list.startBlankWithoutSaves()
  #expect(list.start == .build)
}
