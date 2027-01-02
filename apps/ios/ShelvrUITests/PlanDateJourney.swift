import XCTest

@MainActor
final class PlanDateJourney: XCTestCase {
  override func setUp() async throws {
    continueAfterFailure = false
  }

  func testCityPageShowsItsMapAndPlansAnEvening() {
    let app = Launch.app(seed: true)
    Launch.signInAnonymously(app)

    app.tap(app.buttons["Library"], "the Library button on Home", until: app.buttons["Collections"])
    let houston = app.scrollTo(app.buttons["city-Houston"], "the Houston city card in the Library")
    app.tap(houston, "the Houston city card", until: app.buttons["Plan a date"])

    app.expect(app.staticTexts["Houston"], "the Houston city page title")
    app.expect(app.staticTexts["Map"], "the map section on the city page")
    capture("city")
    app.tap(app.buttons["Plan a date"], "the Plan a date button", until: app.staticTexts["Dinner & drinks"])

    app.expect(app.staticTexts["Dinner & drinks"], "an evening titled Dinner & drinks")
    app.expect(app.staticTexts["Two stops"], "the two-stop evening")
    app.expect(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Lucy'")).firstMatch, "Lucy's as the first stop")
    app.expect(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Marlowe'")).firstMatch, "Marlowe's as the second stop")
    app.expect(app.buttons["Invite your date"], "the Invite your date button")
    capture("date-plan")
  }
}
