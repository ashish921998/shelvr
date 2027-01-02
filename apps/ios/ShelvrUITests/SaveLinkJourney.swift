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
    let link = "https://fixtures.e2e.invalid/lisbon-date-night"
    let field = app.textFields["Paste or type a link…"]
    app.tap(app.buttons["Add"], "the Add button on Home", until: app.buttons["Paste a link"])
    app.tap(app.buttons["Paste a link"], "the Paste a link tile in the Add spots sheet", until: field)
    app.expect(field, "the link field")
    let typingTip = app.staticTexts[
      "Speed up your typing by sliding your finger across the letters to compose a word."
    ]
    if typingTip.waitForExistence(timeout: 5) {
      app.tap(app.buttons["Continue"], "the keyboard tutorial's Continue button", until: typingTip, exists: false)
      app.expectGone(typingTip, "the keyboard tutorial", timeout: 5)
      field.tap()
    }
    field.typeText(link)
    app.expect(app.textFields.matching(NSPredicate(format: "value == %@", link)).firstMatch, "the whole link in the field")
    app.tap(app.buttons["Save"], "the Save button", until: app.staticTexts["Added to Lisbon"])

    app.expect(app.staticTexts["Added to Lisbon"], "the save to settle into Lisbon")
    for place in places {
      app.expect(app.staticTexts[place], "\(place) among the places read from the save", timeout: 5)
    }
    capture("save-added")
    let unmapped = app.buttons["Miradouro da Graça, Not on the map yet, Find on map"]
    let search = app.textFields.matching(NSPredicate(format: "value == 'Miradouro da Graça'")).firstMatch
    app.tap(unmapped, "the way to find an unmapped place", until: search)
    app.expect(search, "the place filled in to search for")
    app.expect(app.staticTexts["Replacing Miradouro da Graça"], "the place that a result would replace", timeout: 5)
    app.tap(app.navigationBars["Edit places"].buttons.firstMatch, "the way back to the places", until: unmapped)
    app.tap(app.buttons["Done"].firstMatch, "the Done button", until: app.buttons["Library"])

    let lisbon = app.buttons["city-Lisbon"]
    let save = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Date night in Lisbon'")).firstMatch
    app.tap(app.buttons["Library"], "the Library button on Home", until: lisbon)
    capture("library")
    app.tap(lisbon, "a Lisbon card among the cities in the Library", until: app.navigationBars.buttons["Library"])
    app.tap(save, "the saved page listed under Lisbon", until: app.buttons["Save actions"])
    app.expect(app.buttons["Save actions"], "the saved page")
    app.expect(app.staticTexts["Date night in Lisbon"], "the saved page's title")
    app.expect(app.staticTexts["Lisbon"], "Lisbon as the saved page's city", timeout: 5)
    capture("saved-page")
  }
}
