import Foundation
import Testing
@testable import ShelvrKit

private let open = CuratedCity(open: true, city: nil)
private let closed = CuratedCity(open: false, city: nil)
private let savedCities = [[], ["Houston"], ["Houston", "Porto"]]

@Test(arguments: savedCities)
func anOpenCitySearchAlwaysShowsTheChooser(saved: [String]) {
  #expect(GoOutCities.withoutChoosing(saved: saved, search: open) == nil)
  #expect(GoOutCities.withoutChoosing(saved: saved, search: CuratedCity(open: true, city: "Lisbon")) == nil)
}

@Test(arguments: zip(savedCities, [nil, "Houston", nil]))
func aClosedCitySearchSkipsTheChooserOnlyForOneSavedCity(saved: [String], expected: String?) {
  #expect(GoOutCities.withoutChoosing(saved: saved, search: closed) == expected)
}

@Test(arguments: savedCities)
func theChooserStaysUntilTheSearchAnswers(saved: [String]) {
  #expect(GoOutCities.withoutChoosing(saved: saved, search: nil) == nil)
}

@Test(arguments: zip(savedCities, ["Houston", nil, "Houston"]))
func anOpenSearchReplacesTheCityInViewOnlyWhenItIsTheOneSavedCity(saved: [String], expected: String?) {
  #expect(GoOutCities.start(inView: "Houston", saved: saved, search: open) == expected)
  #expect(GoOutCities.start(inView: nil, saved: saved, search: open) == nil)
}

@Test func theCityInViewIsMatchedByNameAndKeptWhenItIsAnotherCity() {
  #expect(GoOutCities.start(inView: " houston ", saved: ["Houston"], search: open) == nil)
  #expect(GoOutCities.start(inView: "Galveston", saved: ["Houston"], search: open) == "Galveston")
}

@Test(arguments: savedCities)
func theCityInViewOpensDirectlyWithoutAnOpenSearch(saved: [String]) {
  for search in [closed, nil] {
    #expect(GoOutCities.start(inView: "Houston", saved: saved, search: search) == "Houston")
  }
}

@Test func anOpenSearchShowsTheChooserWhileTheSavedCitiesAreUnknown() {
  let city = GoOutCities.start(inView: "Houston", saved: nil, search: open)
  #expect(city == nil)
  #expect(PlanRoutes.destination(.goOut(city: city)) == .goOutCities(nil))
}

@Test(arguments: [closed, nil])
func unknownSavedCitiesKeepTheCityInViewWithoutAnOpenSearch(search: CuratedCity?) {
  let city = GoOutCities.start(inView: "Houston", saved: nil, search: search)
  #expect(PlanRoutes.destination(.goOut(city: city)) == .goOut(city: "Houston", listID: nil, day: nil))
}

@Test func onlyCitiesWithPlacesCountAsSaved() throws {
  let rows = #"[{"city":"Houston","count":2,"placeCount":2},{"city":"Porto","count":1,"placeCount":0},{"city":"Kyoto","count":1}]"#
  let cities = try JSONDecoder().decode([LibraryCity].self, from: Data(rows.utf8))
  #expect(cities.withPlaces.map(\.city) == ["Houston", "Kyoto"])
}

private let lisbon = CuratedCity(open: true, city: "Lisbon")

@Test func aCitySearchWaitsThenOffersARetryOnlyWhenItFails() {
  #expect(GoOutCities.matches("Lisboa", saved: [], found: open, answered: "", failed: nil) == .loading)
  #expect(GoOutCities.matches("Lisboa", saved: [], found: open, answered: "", failed: "Lisboa") == .failed)
  #expect(GoOutCities.matches("Lisboa", saved: [], found: open, answered: "", failed: "Lis") == .loading)
}

@Test func anAnsweredCitySearchShowsItsCityOrNoMatchEvenIfItFailsLater() {
  for failed in [nil, "Lisboa"] {
    #expect(GoOutCities.matches("Lisboa", saved: [], found: lisbon, answered: "Lisboa", failed: failed) == .cities(added: "Lisbon", saved: []))
    #expect(GoOutCities.matches("Lisboa", saved: [], found: open, answered: "Lisboa", failed: failed) == GoOutCities.Matches.none)
  }
}

@Test func aFailedCitySearchNeverShowsTheCityOfAnEarlierSearch() {
  #expect(GoOutCities.matches("Porto", saved: [], found: lisbon, answered: "Lisboa", failed: "Porto") == .failed)
}

@Test func savedCitiesStayListedWhateverTheSearchDoes() {
  for failed in [nil, "", "Hou"] {
    #expect(GoOutCities.matches("Hou", saved: ["Houston"], found: nil, answered: "", failed: failed) == .cities(added: nil, saved: ["Houston"]))
    #expect(GoOutCities.matches("", saved: ["Houston"], found: nil, answered: "", failed: failed) == .cities(added: nil, saved: ["Houston"]))
  }
  #expect(GoOutCities.matches("", saved: [], found: open, answered: "", failed: nil) == GoOutCities.Matches.none)
}

private func answers<Value: Sendable>(_ values: Value..., failing: Bool = true) -> AsyncThrowingStream<Value, any Error> {
  AsyncThrowingStream { stream in
    values.forEach { stream.yield($0) }
    stream.finish(throwing: failing ? URLError(.badServerResponse) : nil)
  }
}

private func listed(_ cities: String..., cached: Bool = false) -> Fetched<[LibraryCity]> {
  Fetched(value: cities.map(LibraryCity.init(named:)), cached: cached)
}

@MainActor @Test func aFailedSearchCheckIsNotTakenAsOffAndIsAskedAgainOnTheNextTap() async {
  let lookup = GoOutLookup()
  await lookup.followSearch(answers())
  #expect(lookup.search == nil)
  #expect(GoOutCities.withoutChoosing(saved: ["Houston"], search: lookup.search) == nil)
  #expect(lookup.start(inView: "Houston") == "Houston")
  #expect(lookup.searchAttempt == 1)

  await lookup.followSearch(answers(open, failing: false))
  await lookup.followSaved(answers(listed("Houston"), failing: false))
  #expect(lookup.start(inView: "Houston") == nil)
  #expect(lookup.searchAttempt == 1)
}

@MainActor @Test func aSearchThatFailsAfterItsAnswerKeepsTheAnswerAndIsAskedAgain() async {
  for answer in [open, closed] {
    let lookup = GoOutLookup()
    await lookup.followSearch(answers(answer))
    #expect(lookup.search == answer)
    #expect(lookup.start(inView: "Houston") == (answer.open ? nil : "Houston"))
    #expect(lookup.searchAttempt == 1)
  }
}

@MainActor @Test func aSearchTheServerTurnedOffOpensTheCityDirectlyAndIsNotAskedAgain() async {
  let lookup = GoOutLookup()
  await lookup.followSearch(answers(closed, failing: false))
  #expect(lookup.start(inView: "Houston") == "Houston")
  #expect(GoOutCities.withoutChoosing(saved: ["Houston"], search: lookup.search) == "Houston")
  #expect(lookup.searchAttempt == 0)
  #expect(lookup.savedAttempt == 0)
}

@MainActor @Test func savedCitiesThatFailAfterACachedCopyAreUnknownUntilTheServerAnswers() async {
  let lookup = GoOutLookup()
  await lookup.followSearch(answers(open, failing: false))
  await lookup.followSaved(answers(listed("Houston", "Porto", cached: true)))
  #expect(lookup.saved == nil)
  #expect(lookup.start(inView: "Houston") == nil)
  #expect(lookup.savedAttempt == 1)

  await lookup.followSaved(answers(listed("Houston", "Porto", cached: true), failing: false))
  #expect(lookup.saved == nil)
  #expect(lookup.start(inView: "Houston") == nil)

  await lookup.followSaved(answers(listed("Houston", "Porto", cached: true), listed("Houston", "Porto"), failing: false))
  let attempts = lookup.savedAttempt
  #expect(lookup.start(inView: "Houston") == "Houston")
  #expect(lookup.savedAttempt == attempts)
}

@MainActor @Test func aCachedCopyCountsWhileTheFirstAnswerIsOnItsWay() async {
  let lookup = GoOutLookup()
  await lookup.followSearch(answers(open, failing: false))
  #expect(lookup.start(inView: "Houston") == nil)
  await lookup.followSaved(answers(listed("Houston", "Porto", cached: true), failing: false))
  #expect(lookup.start(inView: "Houston") == "Houston")
  #expect(lookup.savedAttempt == 0)
}

@MainActor @Test func aReplacedRequestChangesNothing() async {
  let lookup = GoOutLookup()
  await lookup.followSearch(answers(open, failing: false))
  await lookup.followSaved(answers(listed("Houston", "Porto"), failing: false))
  let replaced = Task {
    withUnsafeCurrentTask { $0?.cancel() }
    await lookup.followSearch(answers(closed))
    await lookup.followSaved(answers(listed("Houston")))
  }
  await replaced.value
  #expect(lookup.search == open)
  #expect(lookup.saved == ["Houston", "Porto"])
  #expect(lookup.start(inView: "Houston") == "Houston")
  #expect(lookup.searchAttempt == 0)
  #expect(lookup.savedAttempt == 0)
}
