import XCTest

@MainActor
final class SaveLinkJourney: XCTestCase {
  private let places = ["Taberna da Rua das Flores", "Miradouro da Graça", "Manteigaria"]

  override func setUp() async throws {
    continueAfterFailure = false
  }

  func testSavedReelSettlesWithItsCityAndPlaces() {
    let app = Launch.app()
    Launch.signInAnonymously(app)
    app.expect(app.buttons["Add"], "the Add button on Home").tap()
    app.expect(app.buttons["Paste a link"], "the Paste a link tile in the Add spots sheet").tap()
    let field = app.expect(app.textFields["Paste or type a link…"], "the link field")
    let typingTip = app.staticTexts[
      "Speed up your typing by sliding your finger across the letters to compose a word."
    ]
    if typingTip.waitForExistence(timeout: 2) {
      app.expect(app.buttons["Continue"], "the keyboard tutorial's Continue button", timeout: 5).tap()
      app.expectGone(typingTip, "the keyboard tutorial", timeout: 5)
      field.tap()
    }
    field.typeText("https://fixtures.e2e.invalid/lisbon-date-night")
    app.buttons["Save"].tap()

    app.expect(app.staticTexts["Added to Lisbon"], "the save to settle into Lisbon")
    for place in places {
      app.expect(app.staticTexts[place], "\(place) among the places read from the save", timeout: 5)
    }
    app.expect(app.buttons["Miradouro da Graça, Not on the map yet, Find on map"], "the way to find an unmapped place").tap()
    app.expect(app.textFields.matching(NSPredicate(format: "value == 'Miradouro da Graça'")).firstMatch, "the place filled in to search for")
    app.expect(app.staticTexts["Replacing Miradouro da Graça"], "the place that a result would replace", timeout: 5)
    app.navigationBars["Edit places"].buttons.firstMatch.tap()
    app.buttons["Done"].firstMatch.tap()

    app.expect(app.buttons["Library"], "the Library button on Home").tap()
    app.expect(app.buttons["city-Lisbon"], "a Lisbon card among the cities in the Library").tap()
    let save = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Date night in Lisbon'")).firstMatch
    app.expect(save, "the saved page listed under Lisbon").tap()
    app.expect(app.staticTexts["Date night in Lisbon"], "the saved page's title")
    app.expect(app.staticTexts["Lisbon"], "Lisbon as the saved page's city", timeout: 5)
  }
}
