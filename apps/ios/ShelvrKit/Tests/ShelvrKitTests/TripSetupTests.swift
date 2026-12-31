import Foundation
import Testing
@testable import ShelvrInbox
@testable import ShelvrKit

@Test func aNewTripAsksWhereWhenLikesStayThenReviews() {
  var setup = TripSetup(city: "")
  #expect(setup.steps == [.place, .when, .stay, .review])
  #expect(setup.step == .place)
  #expect(setup.advance() == false)

  setup.chooseCity("Lisbon", country: "PT")
  #expect(setup.steps == [.place, .when, .likes, .stay, .review])
  #expect(setup.advance() == true)
  #expect(setup.step == .when)
  #expect(setup.timing == .days(3))
  setup.timing = nil
  #expect(setup.canContinue == false)
  setup.timing = .days(4)
  #expect(setup.advance() == true)
  #expect(setup.step == .likes)
  #expect(setup.advance() == true)
  #expect(setup.step == .stay)
  #expect(setup.decideStayLater() == true)
  #expect(setup.step == .review)
  #expect(setup.stay == nil)
  #expect(setup.canContinue == false)
  #expect(setup.advance() == false)
}

@Test func editingAnAnswerFromTheReviewComesStraightBack() {
  var setup = TripSetup(city: "Lisbon", countries: ["PT"])
  setup.advance()
  setup.advance()
  setup.stay = .init(kind: .hotel, name: "Hotel Avenida", lat: 38.71, lng: -9.14)
  setup.advance()
  #expect(setup.step == .review)

  #expect(setup.revisit(.review) == false)
  #expect(setup.revisit(.when) == true)
  setup.timing = .days(5)
  #expect(setup.advance() == true)
  #expect(setup.step == .review)
  #expect(setup.dayCount == 5)
  #expect(setup.stay?.name == "Hotel Avenida")

  #expect(setup.revisit(.likes) == true)
  #expect(setup.goBack() == true)
  #expect(setup.step == .review)
}

@Test func changingTheDestinationKeepsAnswersButDropsTheOldStay() {
  var setup = TripSetup(city: "Lisbon", countries: ["PT"])
  #expect(setup.steps == [.when, .likes, .stay, .review])
  #expect(setup.goBack() == false)
  setup.advance()
  setup.advance()
  setup.stay = .init(kind: .rental, name: "Alfama flat")
  setup.advance()
  setup.changePlace()
  #expect(setup.step == .place)
  #expect(setup.steps.first == .place)
  setup.chooseCity("Lisbon", country: "PT")
  #expect(setup.stay?.name == "Alfama flat")
  setup.chooseCity("Porto", country: "PT")
  #expect(setup.stay == nil)
  #expect(setup.advance() == true)
  #expect(setup.step == .review)
  #expect(setup.city == "Porto")
  #expect(setup.dayCount == 3)
}

@Test func aSharedListTripKeepsItsCityAndCanOnlyBePlanned() {
  var setup = TripSetup(city: "Lisbon", listID: "list1")
  #expect(setup.canSetUpMyself == false)
  #expect(setup.canChangePlace == false)
  setup.changePlace()
  #expect(setup.step == .when)
  #expect(setup.canPlan)
}

@Test func aCountryOnlyTripSkipsLikesAndCanOnlyBeSetUpByHand() {
  var setup = TripSetup(city: "")
  setup.chooseCity("Lisbon", country: "PT")
  setup.chooseCountries(["PT", "ES"], keepingCity: false)
  #expect(setup.city.isEmpty)
  #expect(setup.countries == ["PT", "ES"])
  #expect(setup.canPlan == false)
  #expect(setup.canSetUpMyself)
  #expect(setup.steps == [.place, .when, .stay, .review])
  #expect(setup.canContinue)
}

@Test func namingTheCountryOfACityKeepsTheCity() {
  var setup = TripSetup(city: "Porto")
  setup.chooseCountries(["PT"], keepingCity: true)
  #expect(setup.city == "Porto")
  #expect(setup.canPlan)
}

@Test func likesAreOptionalAndSkippingMeansAMixOfEverything() {
  var setup = TripSetup(city: "Lisbon", countries: ["PT"])
  setup.advance()
  #expect(setup.step == .likes)
  #expect(setup.interests.isEmpty)
  #expect(setup.canContinue)
  #expect(setup.planInterests == TripSetup.surpriseInterests)

  let food = TripSetup.mainGroups[0]
  setup.toggle(food)
  #expect(setup.isOn(food))
  #expect(setup.planInterests == ["food", "coffee"])
  setup.toggle(TripSetup.moreGroups[2])
  setup.toggle(TripSetup.mainGroups[2])
  #expect(setup.planInterests == ["food", "coffee", "outdoors", "shopping"])
  setup.toggle(food)
  #expect(setup.isOn(food) == false)
  #expect(setup.planInterests == ["outdoors", "shopping"])

  setup.advance()
  setup.goBack()
  #expect(setup.step == .likes)
  #expect(setup.planInterests == ["outdoors", "shopping"])
}

@Test func aTripsDatesNameTheYearOnlyWhenItIsNotThisOne() throws {
  let copy = Copy(locale: "en", messages: ["tripPlanner.dateRange": "%{start} – %{end}"])
  func date(_ key: String) throws -> Date { try #require(PlanDay(key)).localDate() }
  let today = try #require(PlanDay("2026-12-31"))
  var setup = TripSetup(city: "Lisbon")
  #expect(setup.span == nil)
  setup.timing = .dates(start: try date("2027-01-03"), end: try date("2027-01-07"))
  #expect(setup.span?.text(copy, today: today) == "Jan 3, 2027 – Jan 7, 2027")
  setup.timing = .dates(start: try date("2026-12-05"), end: try date("2026-12-07"))
  #expect(setup.span?.text(copy, today: today) == "Dec 5 – Dec 7")
  setup.timing = .dates(start: try date("2026-12-05"), end: try date("2026-12-04"))
  #expect(setup.span?.upperBound.key == "2026-12-05")
}

@Test func everyInterestTheBackendKnowsHasATile() {
  let tiled = (TripSetup.mainGroups + TripSetup.moreGroups).flatMap(\.interests)
  #expect(Set(tiled) == Set(TripSetup.interestOptions))
  #expect(Set(TripSetup.surpriseInterests).isSubset(of: Set(TripSetup.interestOptions)))
}

@Test func pickingDaysOnTheCalendarMakesARangeOfAtMostFifteenDays() throws {
  let calendar = Calendar.current
  func day(_ month: Int, _ day: Int) throws -> Date {
    try #require(calendar.date(from: .init(year: 2027, month: month, day: day)))
  }
  var setup = TripSetup(city: "Lisbon")
  setup.useSpecificDates()
  #expect(setup.timing == nil)
  #expect(setup.canContinue == false)

  setup.pickDay(try day(3, 12), calendar: calendar)
  #expect(setup.dayCount == 1)
  #expect(setup.pickingEnd)
  setup.pickDay(try day(3, 15), calendar: calendar)
  #expect(setup.timing == .dates(start: try day(3, 12), end: try day(3, 15)))
  #expect(setup.pickingEnd == false)
  #expect(setup.canContinue)

  setup.pickDay(try day(3, 20), calendar: calendar)
  #expect(setup.timing == .dates(start: try day(3, 20), end: try day(3, 20)))
  setup.pickDay(try day(3, 18), calendar: calendar)
  #expect(setup.timing == .dates(start: try day(3, 18), end: try day(3, 18)))
  setup.pickDay(try day(5, 30), calendar: calendar)
  #expect(setup.dayCount == 15)

  setup.useSpecificDates()
  #expect(setup.dayCount == 15)
  setup.useFlexibleDays()
  #expect(setup.timing == .days(15))
  #expect(setup.startDate == nil)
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

@Test func aCitysCountryComesFromItsSearchMatches() {
  let miami: [(label: String, locality: String, lat: Double?, lng: Double?)] = [
    ("Miami, FL, United States", "Miami", 25.77, -80.19),
    ("Miami, MB, Canada", "Miami", 49.37, -98.24),
    ("Miami Beach, FL, United States", "Miami Beach", 25.79, -80.13),
    ("Miami, OK, United States", "Miami", 36.87, -94.88),
  ]
  #expect(TripSetup.country(of: "Miami", matches: miami, savedNear: (25.76, -80.25), locale: "en") == "US")
  #expect(TripSetup.country(of: "Miami", matches: miami, savedNear: (49.4, -98.3), locale: "en") == "CA")
  #expect(TripSetup.country(of: "Miami", matches: miami, savedNear: nil, locale: "en") == nil)
  #expect(TripSetup.country(of: "Miami", matches: miami, savedNear: (48.85, 2.35), locale: "en") == nil)
  #expect(TripSetup.country(of: "miami beach", matches: miami, savedNear: nil, locale: "en") == "US")
  #expect(TripSetup.country(of: "Porto", matches: miami, savedNear: nil, locale: "en") == nil)
}

@Test func aChangedAnswerMakesANewPlanRequest() {
  var setup = TripSetup(city: "Lisbon")
  let first = setup.planRequest
  #expect(setup.planRequest == first)
  setup.pace = "packed"
  #expect(setup.planRequest != first)
  setup.pace = "balanced"
  #expect(setup.planRequest == first)
  setup.timing = .days(4)
  #expect(setup.planRequest != first)
  setup.timing = .days(3)
  setup.stay = .init(kind: .hotel, name: "Memmo Alfama", lat: 38.71, lng: -9.13)
  #expect(setup.planRequest != first)
  setup.stay = nil
  setup.toggle(TripSetup.mainGroups[0])
  #expect(setup.planRequest != first)
  setup.toggle(TripSetup.mainGroups[0])
  #expect(setup.planRequest == first)
  let blank = setup.blankRequest
  setup.chooseCountries(["PT"], keepingCity: true)
  #expect(setup.planRequest == first)
  #expect(setup.blankRequest != blank)
}

@Test func aSubmissionKeepsItsOperationIDUntilTheFormChangesOrSucceeds() {
  var setup = TripSetup(city: "Lisbon")
  var submission = TripSetup.Submission<TripSetup.PlanRequest>()
  let first = submission.operationID(for: setup.planRequest)
  #expect(submission.operationID(for: setup.planRequest) == first)
  setup.pace = "packed"
  let changed = submission.operationID(for: setup.planRequest)
  #expect(changed != first)
  setup.pace = "balanced"
  #expect(submission.operationID(for: setup.planRequest) != first)
  let kept = submission.operationID(for: setup.planRequest)
  submission.finish()
  #expect(submission.operationID(for: setup.planRequest) != kept)
  var other = TripSetup.Submission<TripSetup.PlanRequest>()
  #expect(other.operationID(for: setup.planRequest) != submission.operationID(for: setup.planRequest))
}

@Test func changingCountriesClearsTheStay() {
  var setup = TripSetup(city: "")
  setup.chooseCountries(["PT"], keepingCity: false)
  setup.stay = .init(kind: .hotel, name: "Memmo Alfama", lat: 38.71, lng: -9.13)
  setup.chooseCountries(["PT"], keepingCity: false)
  #expect(setup.stay != nil)
  setup.chooseCountries(["JP"], keepingCity: false)
  #expect(setup.stay == nil)
  #expect(setup.countries == ["JP"])
}

@Test func choosingTheSameCityInAnotherCountryClearsTheStay() {
  var setup = TripSetup(city: "")
  setup.chooseCity("Cambridge", country: "GB")
  setup.stay = .init(kind: .hotel, name: "University Arms", lat: 52.2, lng: 0.12)
  setup.chooseCity("Cambridge", country: "GB")
  #expect(setup.stay != nil)
  setup.chooseCity("Cambridge", country: nil)
  #expect(setup.stay != nil)
  setup.chooseCity("Cambridge", country: "GB")
  setup.chooseCity("Cambridge", country: "US")
  #expect(setup.stay == nil)
  #expect(setup.countries == ["US"])
}

@Test func backingOutOfUnfinishedDatesKeepsTheEarlierTiming() {
  var setup = TripSetup(city: "Lisbon", countries: ["PT"])
  setup.advance()
  setup.advance()
  setup.advance()
  #expect(setup.step == .review)

  #expect(setup.revisit(.when) == true)
  setup.useSpecificDates()
  #expect(setup.timing == nil)
  #expect(setup.goBack() == true)
  #expect(setup.step == .review)
  #expect(setup.timing == .days(3))

  #expect(setup.revisit(.when) == true)
  setup.timing = .days(5)
  #expect(setup.goBack() == true)
  #expect(setup.timing == .days(5))
}

@Test func changingThePlaceOnTheFirstWalkGoesBackToThatStep() {
  var setup = TripSetup(city: "Lisbon", countries: ["PT"])
  #expect(setup.advance() == true)
  let origin = setup.step
  #expect(origin != .when)
  setup.changePlace()
  #expect(setup.step == .place)
  #expect(setup.goBack() == true)
  #expect(setup.step == origin)
  #expect(setup.goBack() == true)
  #expect(setup.step == .when)
}

@Test func changingThePlaceFromAnEditGoesBackToThatEdit() {
  var setup = TripSetup(city: "Lisbon", countries: ["PT"])
  setup.advance()
  setup.advance()
  setup.advance()
  #expect(setup.revisit(.when) == true)
  setup.useSpecificDates()
  setup.changePlace()
  #expect(setup.step == .place)
  #expect(setup.goBack() == true)
  #expect(setup.step == .when)
  #expect(setup.goBack() == true)
  #expect(setup.step == .review)
  #expect(setup.timing == .days(3))

  #expect(setup.revisit(.when) == true)
  setup.useSpecificDates()
  setup.changePlace()
  setup.chooseCity("Porto", country: "PT")
  #expect(setup.advance() == true)
  #expect(setup.step == .review)
  #expect(setup.timing == .days(3))

  setup.changePlace()
  #expect(setup.goBack() == true)
  #expect(setup.step == .review)
}
