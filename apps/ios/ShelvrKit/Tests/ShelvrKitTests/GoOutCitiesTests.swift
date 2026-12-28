import Foundation
import Testing
@testable import ShelvrKit

private let open = CuratedCity(open: true, city: nil)
private let savedCities = [[], ["Houston"], ["Houston", "Porto"]]

@Test(arguments: savedCities)
func anOpenCitySearchAlwaysShowsTheChooser(saved: [String]) {
  #expect(GoOutCities.withoutChoosing(saved: saved, search: open) == nil)
  #expect(GoOutCities.withoutChoosing(saved: saved, search: CuratedCity(open: true, city: "Lisbon")) == nil)
}

@Test(arguments: zip(savedCities, [nil, "Houston", nil]))
func aClosedCitySearchSkipsTheChooserOnlyForOneSavedCity(saved: [String], expected: String?) {
  #expect(GoOutCities.withoutChoosing(saved: saved, search: .closed) == expected)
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
  for search in [CuratedCity.closed, nil] {
    #expect(GoOutCities.start(inView: "Houston", saved: saved, search: search) == "Houston")
  }
}

@Test func anOpenSearchShowsTheChooserWhileTheSavedCitiesAreUnknown() {
  let city = GoOutCities.start(inView: "Houston", saved: nil, search: open)
  #expect(city == nil)
  #expect(PlanRoutes.destination(.goOut(city: city)) == .goOutCities(nil))
}

@Test(arguments: [CuratedCity.closed, nil])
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
