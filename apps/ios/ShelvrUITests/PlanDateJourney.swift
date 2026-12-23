import XCTest

@MainActor
final class PlanDateJourney: XCTestCase {
  override func setUp() async throws {
    continueAfterFailure = false
  }

  func testCityPageShowsItsMapAndPlansAnEvening() {
    let app = Launch.app(seed: true)
    Launch.signInAnonymously(app)

    app.expect(app.buttons["Library"], "the Library button on Home").tap()
    app.scrollTo(app.buttons["city-Houston"], "the Houston city card in the Library").tap()

    app.expect(app.staticTexts["Houston"], "the Houston city page title")
    app.expect(app.staticTexts["Map"], "the map section on the city page")
    app.expect(app.buttons["Plan a date"], "the Plan a date button").tap()

    app.expect(app.staticTexts["Dinner & drinks"], "an evening titled Dinner & drinks")
    app.expect(app.staticTexts["Two stops"], "the two-stop evening")
    app.expect(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Lucy'")).firstMatch, "Lucy's as the first stop")
    app.expect(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Marlowe'")).firstMatch, "Marlowe's as the second stop")
    app.expect(app.buttons["Invite your date"], "the Invite your date button")
  }
}
