import Testing
@testable import ShelvrKit

@Test func onlyPersonalPlanningAndPlaceEditingNeedProOnEntry() throws {
  for path in ["/date-plan", "/date-plan?city=Lisbon", "/new-trip", "/new-trip?mode=generate", "/edit-save-places?itemId=a"] {
    #expect(PlanRoutes.proPlacement(try #require(AppLink(path))) != nil)
  }
  for path in ["/go-out?city=Lisbon", "/date-plan?listId=a&city=Lisbon", "/new-trip?listId=a", "/trip-plan/a", "/item/a", "/add-spots"] {
    #expect(PlanRoutes.proPlacement(try #require(AppLink(path))) == nil)
  }
}

@Test func lapsedMembersCanReachOnlySharedPlanningAndAccountRoutes() throws {
  for path in ["/saves", "/item/a", "/date-plan?city=Lisbon", "/new-trip?listId=", "/date-plan?listId&listId=a", "/add"] {
    #expect(!PlanRoutes.allowedWithoutPersonalAccess(try #require(AppLink(path))))
  }
  for path in ["/settings", "/support", "/list-invite/t", "/shared-trip-links", "/collections",
    "/date-plan?listId=a&city=Lisbon", "/add-trip-stop?tripId=a&day=1"] {
    #expect(PlanRoutes.allowedWithoutPersonalAccess(try #require(AppLink(path))))
  }
}

@Test func planReadsGatePersonalRoutesWhileSharedAccessRemainsAvailable() throws {
  for path in ["/settings", "/profile", "/paywall", "/collections", "/shared-list/a",
    "/list-invite/t", "/passport-invite/t", "/shared-trip-links", "/date-plan?listId=a",
    "/trip-plan/a", "/add-trip-stop?tripId=a"] {
    #expect(!PlanRoutes.needsLoadedPlan(try #require(AppLink(path))))
  }
  for path in ["/saves", "/item/a", "/new-trip", "/date-plan?listId&listId=a", "/add-list-place?listId="] {
    #expect(PlanRoutes.needsLoadedPlan(try #require(AppLink(path))))
  }
}

@Test func everyNewTripLinkOpensTheStepsExceptAListWithoutACity() throws {
  func destination(_ path: String) throws -> PlanRoutes.Destination? {
    PlanRoutes.destination(try #require(AppLink(path)))
  }
  #expect(try destination("/new-trip") == .trip(city: "", listID: nil, start: nil))
  #expect(try destination("/new-trip?city=%20Lisbon%20") == .trip(city: "Lisbon", listID: nil, start: nil))
  #expect(try destination("/new-trip?mode=generate&city=Porto") == .trip(city: "Porto", listID: nil, start: nil))
  #expect(try destination("/new-trip?city=Lisbon&listId=a") == .trip(city: "Lisbon", listID: "a", start: nil))
  #expect(try destination("/new-trip?listId=a") == .listCities(id: "a", start: .trip(nil)))
  #expect(try destination("/new-trip/extra?city=Porto") == nil)
}

@Test(arguments: ["", "%20", "%09%20%0A"])
func aSharedTripWithABlankCityKeepsTheListAndDayThroughSelection(blank: String) throws {
  let day = try #require(PlanDay("2026-12-18"))
  let link = try #require(AppLink("/new-trip?listId=a&city=\(blank)&date=2026-12-18"))
  guard case let .listCities(id, start) = PlanRoutes.destination(link) else {
    Issue.record("Expected a shared city picker")
    return
  }
  let chosen = AppLink.plan(start, city: "São Paulo", listID: id)
  #expect(PlanRoutes.destination(chosen) == .trip(city: "São Paulo", listID: "a", start: day))
  #expect(PlanRoutes.allowedWithoutPersonalAccess(chosen))
  #expect(PlanRoutes.proPlacement(chosen) == nil)
}

@Test func personalCityPickersKeepTheirPlannerAndDay() throws {
  let day = try #require(PlanDay("2026-12-18"))
  let date = try #require(AppLink("/date-plan?date=2026-12-18"))
  #expect(PlanRoutes.destination(date) == .dateCities(day))
  #expect(PlanRoutes.destination(.goOut(date: day)) == .goOutCities(day))
  #expect(PlanRoutes.destination(.datePlan(city: "Kyoto", date: day)) == .date(city: "Kyoto", listID: nil, day: day))
  #expect(PlanRoutes.destination(.goOut(city: "Kyoto", date: day)) == .goOut(city: "Kyoto", listID: nil, day: day))
}

@Test(arguments: ["date-plan", "go-out"])
func sharedCitySelectionPreservesTheRequestedPlanner(route: String) throws {
  let day = try #require(PlanDay("2026-12-18"))
  for date in [nil, day] {
    let query = date.map { "&date=" + $0.key } ?? ""
    let link = try #require(AppLink("/\(route)?listId=a" + query))
    guard case let .listCities(id, start) = PlanRoutes.destination(link) else {
      Issue.record("Expected a shared city picker")
      return
    }
    let chosen = AppLink.plan(start, city: "São Paulo", listID: id)
    let direct = try #require(AppLink("/\(route)?listId=a&city=S%C3%A3o%20Paulo" + query))
    #expect(chosen.path == [route])
    #expect(PlanRoutes.destination(chosen) == PlanRoutes.destination(direct))
    #expect(PlanRoutes.allowedWithoutPersonalAccess(chosen))
    #expect(PlanRoutes.proPlacement(chosen) == nil)
  }
}

@Test func aLinkSavedFromADatePlanRevealsAboveThatPlan() throws {
  let city = try #require(AppLink("/city/Lisbon"))
  let plan = try #require(AppLink("/date-plan?city=Lisbon&date=2026-12-18"))
  let addFromSheet = try #require(PlanRoutes.fromAddSpots("/add"))
  let add = try #require(AppLink("/add"))
  let reveal = try #require(AppLink("/spots/a"))
  #expect(PlanRoutes.pathAfterSave([city, plan, addFromSheet], reveal: reveal) == [city, plan, reveal])
  let calendar = try #require(AppLink("/calendar"))
  #expect(PlanRoutes.pathAfterSave([plan, calendar, addFromSheet], reveal: reveal) == [reveal])
  #expect(PlanRoutes.revealReturnsToPlan([city, plan, reveal]))
  #expect(PlanRoutes.pathAfterSave([addFromSheet], reveal: reveal) == [reveal])
  #expect(PlanRoutes.pathAfterSave([plan, add], reveal: reveal) == [reveal])
  #expect(PlanRoutes.pathAfterSave([city, addFromSheet], reveal: reveal) == [reveal])
  #expect(!PlanRoutes.revealReturnsToPlan([reveal]))
  #expect(!PlanRoutes.revealReturnsToPlan([city, reveal]))
}

@Test func aPlaceAddedFromADatePlanReturnsToThatPlan() throws {
  let city = try #require(AppLink("/city/Lisbon"))
  let plan = try #require(AppLink("/date-plan?city=Lisbon&date=2026-12-18"))
  let addPlace = try #require(PlanRoutes.fromAddSpots("/add-place"))
  let porto = try #require(AppLink("/city/Porto"))
  #expect(PlanRoutes.pathAfterPlaceSave([city, plan, addPlace], otherwise: porto) == [city, plan])
  let calendar = try #require(AppLink("/calendar"))
  #expect(PlanRoutes.pathAfterPlaceSave([plan, calendar, addPlace], otherwise: porto) == [porto])
  #expect(PlanRoutes.pathAfterPlaceSave([addPlace], otherwise: porto) == [porto])
  #expect(PlanRoutes.pathAfterPlaceSave([city, addPlace], otherwise: porto) == [porto])
}
