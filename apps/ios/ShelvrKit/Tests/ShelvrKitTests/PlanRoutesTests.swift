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
  func setup(_ path: String) throws -> (city: String, listID: String?, start: PlanDay?)? {
    PlanRoutes.tripSetup(try #require(AppLink(path)))
  }
  let blank = try #require(try setup("/new-trip"))
  #expect(blank.city.isEmpty && blank.listID == nil)
  let city = try #require(try setup("/new-trip?city=%20Lisbon%20"))
  #expect(city.city == "Lisbon" && city.listID == nil)
  let generate = try #require(try setup("/new-trip?mode=generate&city=Porto"))
  #expect(generate.city == "Porto")
  let list = try #require(try setup("/new-trip?city=Lisbon&listId=a"))
  #expect(list.city == "Lisbon" && list.listID == "a")
  #expect(try setup("/new-trip?listId=a") == nil)
  #expect(try setup("/date-plan?city=Lisbon") == nil)
}

@Test func aLinkSavedFromADatePlanRevealsAboveThatPlan() throws {
  let city = try #require(AppLink("/city/Lisbon"))
  let plan = try #require(AppLink("/date-plan?city=Lisbon&date=2026-12-18"))
  let addFromSheet = try #require(AppLink("/add?via=add-spots"))
  let add = try #require(AppLink("/add"))
  let reveal = try #require(AppLink("/spots/a"))
  #expect(PlanRoutes.pathAfterSave([city, plan, addFromSheet], reveal: reveal) == [city, plan, reveal])
  let howToShare = try #require(AppLink("/how-to-share?via=add-spots"))
  #expect(PlanRoutes.pathAfterSave([city, plan, howToShare, add], reveal: reveal) == [city, plan, reveal])
  let calendar = try #require(AppLink("/calendar"))
  #expect(PlanRoutes.pathAfterSave([plan, calendar, addFromSheet], reveal: reveal) == [reveal])
  #expect(PlanRoutes.revealReturnsToPlan([city, plan, reveal]))
  #expect(PlanRoutes.pathAfterSave([addFromSheet], reveal: reveal) == [reveal])
  #expect(PlanRoutes.pathAfterSave([plan, add], reveal: reveal) == [reveal])
  #expect(PlanRoutes.pathAfterSave([city, addFromSheet], reveal: reveal) == [reveal])
  let legacy = try #require(AppLink("/add-spots"))
  #expect(PlanRoutes.pathAfterSave([city, plan, legacy, add], reveal: reveal) == [city, plan, reveal])
  #expect(!PlanRoutes.revealReturnsToPlan([reveal]))
  #expect(!PlanRoutes.revealReturnsToPlan([city, reveal]))
}

@Test func aPlaceAddedFromADatePlanReturnsToThatPlan() throws {
  let city = try #require(AppLink("/city/Lisbon"))
  let plan = try #require(AppLink("/date-plan?city=Lisbon&date=2026-12-18"))
  let addPlace = try #require(AppLink("/add-place?via=add-spots"))
  let porto = try #require(AppLink("/city/Porto"))
  #expect(PlanRoutes.pathAfterPlaceSave([city, plan, addPlace], otherwise: porto) == [city, plan])
  let calendar = try #require(AppLink("/calendar"))
  #expect(PlanRoutes.pathAfterPlaceSave([plan, calendar, addPlace], otherwise: porto) == [porto])
  #expect(PlanRoutes.pathAfterPlaceSave([addPlace], otherwise: porto) == [porto])
  #expect(PlanRoutes.pathAfterPlaceSave([city, addPlace], otherwise: porto) == [porto])
}
