import Foundation
import Testing
@testable import ShelvrKit

private let reel = """
  {"_id":"s1","_creationTime":1,"status":"ready","cities":["Miami","New York"],"placePins":[
  {"name":"Wynwood Walls","city":"Miami","lat":25.8010,"lng":-80.1994,"appleId":"w1"},
  {"name":"Little Havana","city":"Miami","lat":25.7656,"lng":-80.2196},
  {"name":"Vizcaya Museum & Gardens","city":"Miami","lat":25.7443,"lng":-80.2105},
  {"name":"The High Line","city":"New York","lat":40.7480,"lng":-74.0048}]}
  """

private func revealed() throws -> (cities: [String], pins: [EditablePlace]) {
  let save = try JSONDecoder().decode(LibrarySave.self, from: Data(reel.utf8))
  guard case let .spots(cities, pins, unplaced) = SaveSpotReveal.result(save: save, loaded: true, waited: 1, readyFor: 0) else {
    throw CancellationError()
  }
  #expect(unplaced.isEmpty)
  return (cities, pins)
}

private func mine(_ pin: EditablePlace, item: String = "s1") throws -> MapPlace {
  try #require(MapPlace.saved(itemID: item, pin: pin))
}

@Test func aShareRevealThatArrivesLateNeverReplacesWhereThePersonIs() throws {
  let share = try #require(AppLink("/spots/s1?source=share"))
  let review = try #require(AppLink("/spots/s1"))
  let howToShare = try #require(AppLink("/how-to-share"))
  let addSpots = try #require(AppLink("/add-spots"))
  #expect(SaveSpotReveal.arrival(of: share, over: [], returnedTo: nil) == .open)
  #expect(SaveSpotReveal.arrival(of: share, over: [], returnedTo: [howToShare]) == .open)
  #expect(SaveSpotReveal.arrival(of: share, over: [addSpots, howToShare], returnedTo: [addSpots, howToShare]) == .open)
  let moved = [AppLink.city("Miami"), .item("s9")]
  let parked = SaveSpotReveal.arrival(of: share, over: moved, returnedTo: [howToShare])
  #expect(parked == .park(review))
  #expect(SaveSpotReveal.arrival(of: share, over: moved, returnedTo: nil) == .park(review))
  guard case let .park(link) = parked else { return }
  #expect(!link.query.contains { $0.name == "source" })
  #expect(SaveSpotReveal.arrival(of: share, over: [review], returnedTo: [review]) == .ignore)
  let other = try #require(AppLink("/spots/s7"))
  let second = try #require(AppLink("/spots/s8?source=share"))
  let parkedSecond = try #require(AppLink("/spots/s8"))
  #expect(SaveSpotReveal.arrival(of: second, over: [other], returnedTo: [other]) == .park(parkedSecond))
  let editing = [other, try #require(AppLink("/edit-save-places?itemId=s7"))]
  #expect(SaveSpotReveal.arrival(of: second, over: editing, returnedTo: editing) == .park(parkedSecond))
  let fixing = [AppLink.item("s9"), try #require(AppLink("/edit-save-places?itemId=s9"))]
  #expect(SaveSpotReveal.arrival(of: second, over: fixing, returnedTo: fixing) == .park(parkedSecond))
  #expect(SaveSpotReveal.arrival(of: share, over: [.city("Miami"), share], returnedTo: []) == .ignore)
  #expect(SaveSpotReveal.arrival(of: share, over: [], returnedTo: [], sameTab: false) == .park(review))
  let switched = SaveSpotReveal.arrive(share, over: [], returnedTo: [], sameTab: false, parked: [])
  #expect(switched.open == nil && switched.parked == [review])
}

@Test func doneFramesOnlyTheKeptPlacesOfTheChosenCity() throws {
  let (cities, pins) = try revealed()
  #expect(cities == ["Miami", "New York"])
  let kept = pins.filter { $0.name != "Vizcaya Museum & Gardens" }
  let miami = try #require(SaveSpotReveal.overview(itemID: "s1", kept: kept, cities: cities, around: nil))
  #expect(miami.places.map(\.name) == ["Wynwood Walls", "Little Havana"])
  #expect(!miami.opensSheet)
  let highLine = try #require(kept.first { $0.name == "The High Line" })
  let newYork = try #require(SaveSpotReveal.overview(itemID: "s1", kept: kept, cities: cities, around: highLine))
  #expect(newYork.places.map(\.name) == ["The High Line"])
  #expect(SaveSpotReveal.overview(itemID: "s1", kept: [], cities: cities, around: nil) == nil)
}

@Test func theMapReceivesTheSavesPlacesAndLiftsFiltersThatHideThem() throws {
  let (cities, pins) = try revealed()
  let kept = pins.filter { $0.name != "Vizcaya Museum & Gardens" }
  let focus = try #require(SaveSpotReveal.overview(itemID: "s1", kept: kept, cities: cities, around: nil))
  let onMap = try kept.map { try mine($0) }
  let elsewhere = MapPlace(source: .saved(itemID: "s2"), name: "Joe's Cafe", lat: 25.7, lng: -80.3, appleId: nil, city: "Miami",
    category: nil, cuisine: nil, kinds: [.coffee])
  let labels = onMap.prefix(2).map(\.id)
  #expect(focus.target(in: onMap + [elsewhere]) == .overview(labels: labels, places: Array(onMap.prefix(2))))
  let lifted = MapFilters(kinds: [.coffee], search: "joe").showing(labels, saved: onMap + [elsewhere], visits: [])
  #expect(lifted == MapFilters())
  #expect(MapFilters(kinds: [.coffee]).showing(["gone"], saved: onMap, visits: []) == MapFilters(kinds: [.coffee]))
  #expect(focus.target(in: []) == .overview(labels: [], places: focus.places))
  #expect(!focus.target(in: []).matchedEveryPlace)
  #expect(!focus.target(in: [onMap[0]]).matchedEveryPlace)
  #expect(focus.target(in: onMap + [elsewhere]).matchedEveryPlace)
  let single = try #require(MapFocus(itemID: "s1", pin: kept[0]))
  #expect(single.target(in: onMap).matchedEveryPlace)
  #expect(!single.target(in: []).matchedEveryPlace)
  #expect(focus.reshows(after: focus.target(in: [onMap[0], elsewhere]), in: onMap))
  #expect(!focus.reshows(after: focus.target(in: [onMap[0]]), in: [onMap[0], elsewhere]))
  #expect(!focus.reshows(after: focus.target(in: onMap), in: []))
}

@Test func goOutFromTheMapKeepsTheCityInViewAndOffersOnlyASavedPlaceInIt() throws {
  let (_, pins) = try revealed()
  let wynwood = try mine(pins[0])
  let start = DateStart(place: wynwood)
  let link = AppLink.goOut(inView: "Miami", inspected: wynwood)
  #expect(link.query.first { $0.name == "city" }?.value == "Miami")
  #expect(PlanRoutes.firstSpot(link) == start)
  #expect(PlanRoutes.firstSpot(AppLink.goOut(inView: nil, inspected: wynwood)) == start)
  #expect(AppLink.goOut(inView: nil, inspected: wynwood).query.first { $0.name == "city" }?.value == "Miami")
  #expect(AppLink.goOut(inView: "New York", inspected: wynwood) == .goOut(city: "New York"))
  let discover = MapPlace(source: .discover(placeID: "p", features: []), name: "Wynwood Walls", lat: 25.8010, lng: -80.1994,
    appleId: "w1", city: "Miami", category: nil, cuisine: nil, kinds: [])
  #expect(AppLink.goOut(inView: "Miami", inspected: discover) == .goOut(city: "Miami"))
  #expect(AppLink.goOut(inView: nil, inspected: nil) == .goOut())
  #expect(AppLink.goOut(city: nil, first: start) == .goOut())
}

@Test func aChosenFirstStopAndDaySurviveTheLinkToTheDatePlanner() throws {
  let day = try #require(PlanDay("2026-12-18"))
  let start = DateStart(name: "Café & Bar #1", lat: 25.8, lng: -80.2, appleId: nil)
  let link = AppLink.plan(.evening(day), city: "Miami", first: start)
  #expect(PlanRoutes.firstSpot(link) == start)
  #expect(link.query.first { $0.name == "date" }?.value == "2026-12-18")
  #expect(PlanRoutes.proPlacement(link) == "make_plan")
  #expect(PlanRoutes.firstSpot(AppLink.plan(.evening(day), city: "Miami")) == nil)
  #expect(PlanRoutes.firstSpot(AppLink.plan(.trip(day), city: "Miami", first: start)) == nil)
  for path in ["/date-plan?city=Miami&first=&firstLat=1&firstLng=1", "/date-plan?city=Miami&first=Bar&firstLat=95&firstLng=1",
    "/date-plan?city=Miami&first=Bar&firstLat=1", "/item/a?first=Bar&firstLat=1&firstLng=1"] {
    let link = try #require(AppLink(path))
    #expect(PlanRoutes.firstSpot(link) == nil)
  }
  let typed = try #require(AppLink("/date-plan?city=Miami&first=Bar&firstLat=1.5&firstLng=-2&firstApple=x"))
  #expect(PlanRoutes.firstSpot(typed) == DateStart(name: "Bar", lat: 1.5, lng: -2, appleId: "x"))
}

@Test func onlyAPlaceThePlannerCanStartFromIsOffered() {
  let start = DateStart(name: "Wynwood Walls", lat: 25.8010, lng: -80.1994, appleId: "w1")
  let listed = [DateStart(name: "Wynwood Walls (Art District)", lat: 25.8011, lng: -80.1995, appleId: "w1"),
    DateStart(name: "Ball & Chain", lat: 25.7655, lng: -80.2195, appleId: "b1")]
  #expect(start.matching(in: listed) == listed[0])
  let plain = DateStart(name: "wynwood  walls", lat: 25.8012, lng: -80.1990, appleId: nil)
  #expect(plain.matching(in: [DateStart(name: "Wynwood Walls", lat: 25.8010, lng: -80.1994, appleId: nil)])?.name == "Wynwood Walls")
  #expect(plain.matching(in: [DateStart(name: "Wynwood Walls", lat: 25.82, lng: -80.1994, appleId: nil)]) == nil)
  #expect(plain.matching(in: [DateStart(name: "Wynwood Walls", lat: 25.8036, lng: -80.1990, appleId: nil)]) != nil)
  #expect(plain.matching(in: [DateStart(name: "Wynwood Walls", lat: 25.8041, lng: -80.1990, appleId: nil)]) == nil)
  #expect(plain.matching(in: listed) == nil)
  #expect(start.matching(in: []) == nil)
  let otherBranch = DateStart(name: "Wynwood Walls", lat: 25.8013, lng: -80.1992, appleId: "w2")
  #expect(start.matching(in: [otherBranch]) == nil)
  #expect(plain.matching(in: [otherBranch]) == otherBranch)
  #expect(start.matching(in: [DateStart(name: "Wynwood Walls", lat: 25.8011, lng: -80.1994, appleId: nil)]) != nil)
}

@Test func aCalendarDaySurvivesIntoTheTripPlanner() throws {
  let day = try #require(PlanDay("2026-12-18"))
  let setup = try #require(PlanRoutes.tripSetup(AppLink.plan(.trip(day), city: "Miami")))
  #expect(setup.city == "Miami" && setup.start == day && setup.listID == nil)
  let undated = try #require(PlanRoutes.tripSetup(AppLink.plan(.trip(nil), city: "Miami")))
  #expect(undated.start == nil)
  var utc = Calendar(identifier: .gregorian)
  utc.timeZone = .gmt
  let trip = TripSetup(city: setup.city, start: day.localDate(timeZone: .gmt), calendar: utc)
  #expect(trip.step == .when)
  #expect(trip.startDate == day.date)
  #expect(trip.timing == .dates(start: day.date, end: day.adding(2).date))
  #expect(TripSetup(city: "Miami").timing == .days(3))
}

@Test func aSavedPlaceChosenOnTheMapCarriesIntoTheTripPlannerLink() throws {
  let (_, pins) = try revealed()
  let wynwood = try mine(pins[0])
  let include = try #require(TripInclude(place: wynwood))
  let goOut = AppLink.goOut(inView: "Miami", inspected: wynwood)
  #expect(PlanRoutes.tripInclude(goOut) == include)
  #expect(include.itemID == "s1")
  #expect(include.name == wynwood.name)
  #expect(include.lat == wynwood.lat && include.lng == wynwood.lng)
  #expect(PlanRoutes.tripInclude(AppLink.goOut(inView: "New York", inspected: wynwood)) == nil)
  let day = try #require(PlanDay("2026-12-18"))
  let chosen = AppLink.plan(.trip(day), city: "Miami", include: include)
  #expect(PlanRoutes.tripInclude(chosen) == include)
  #expect(PlanRoutes.tripSetup(chosen)?.start == day)
  #expect(PlanRoutes.tripInclude(AppLink.plan(.trip(day), city: "Miami")) == nil)
  #expect(PlanRoutes.tripInclude(AppLink.plan(.trip(day), city: "Miami", listID: "l1", include: include)) == nil)
  #expect(PlanRoutes.tripInclude(AppLink.plan(.evening(day), city: "Miami", include: include)) == nil)
  let discover = MapPlace(source: .discover(placeID: "p", features: []), name: "Wynwood Walls", lat: 25.8010, lng: -80.1994,
    appleId: "w1", city: "Miami", category: nil, cuisine: nil, kinds: [])
  #expect(TripInclude(place: discover) == nil)
  let typed = try #require(AppLink("/new-trip?city=Miami&includeItem=&includeName=Bar"))
  #expect(PlanRoutes.tripInclude(typed) == nil)
  let named = try #require(AppLink("/new-trip?city=Miami&includeItem=s1&includeName=Bar&includeLat=91&includeLng=1"))
  #expect(PlanRoutes.tripInclude(named)?.lat == nil)
}

@Test func aChosenPlaceIsPartOfTheTripRequestAndLeavesWithItsCity() throws {
  let (_, pins) = try revealed()
  let include = try #require(TripInclude(place: try mine(pins[0])))
  var setup = TripSetup(city: "Miami", include: include)
  var planning = TripSetup.Submission<TripSetup.PlanRequest>()
  let with = planning.operationID(for: setup.planRequest)
  #expect(planning.operationID(for: setup.planRequest) == with)
  setup.include = nil
  #expect(planning.operationID(for: setup.planRequest) != with)
  setup.include = include
  setup.chooseCity("Miami", country: nil)
  #expect(setup.include == include)
  setup.chooseCity("Orlando", country: nil)
  #expect(setup.include == nil)
  var abroad = TripSetup(city: "Miami", countries: ["US"], include: include)
  abroad.chooseCity("Miami", country: "US")
  #expect(abroad.include == include)
  abroad.chooseCity("Miami", country: "PE")
  #expect(abroad.include == nil)
  #expect(TripSetup(city: "Miami", listID: "l1", include: include).include == nil)
  #expect(TripSetup(city: "", include: include).include == nil)
}
