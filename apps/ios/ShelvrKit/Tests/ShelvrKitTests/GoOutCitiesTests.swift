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
  #expect(GoOutCities.start(inView: "Houston", saved: nil, search: open) == "Houston")
}

@Test func onlyCitiesWithPlacesCountAsSaved() throws {
  let rows = #"[{"city":"Houston","count":2,"placeCount":2},{"city":"Porto","count":1,"placeCount":0},{"city":"Kyoto","count":1}]"#
  let cities = try JSONDecoder().decode([LibraryCity].self, from: Data(rows.utf8))
  #expect(cities.withPlaces.map(\.city) == ["Houston", "Kyoto"])
}
