import XCTest

@MainActor
final class ProbeJourney: XCTestCase {
  override func setUp() async throws {
    continueAfterFailure = true
  }

  func testSignInLink() {
    let app = Launch.app()
    repeatTap("signin", app.buttons["Already have an account? Sign in"], reaching: app.buttons["Continue without an account"]) {
      app.buttons["Back"].firstMatch.tap()
    }
  }

  func testSpotsTicking() {
    spots("ticking", probe: [])
  }

  func testSpotsStill() {
    spots("still", probe: ["-ShelvrE2EProbeStill"])
  }

  private func spots(_ name: String, probe: [String]) {
    let app = Launch.app(probe: probe)
    Launch.signInAnonymously(app)
    app.expect(app.buttons["Add"], "the Add button on Home", timeout: 120).tap()
    app.expect(app.buttons["Paste a link"], "the Paste a link tile").tap()
    let field = app.expect(app.textFields["Paste or type a link…"], "the link field")
    if app.buttons["Continue"].waitForExistence(timeout: 5) {
      app.buttons["Continue"].tap()
      field.tap()
    }
    field.typeText("https://fixtures.e2e.invalid/lisbon-date-night")
    app.buttons["Save"].tap()
    app.expect(app.staticTexts["Added to Lisbon"], "the save to settle into Lisbon", timeout: 60)
    repeatTap(name, app.buttons["Miradouro da Graça, Not on the map yet, Find on map"], reaching: app.navigationBars["Edit places"]) {
      app.navigationBars["Edit places"].buttons.firstMatch.tap()
    }
  }

  private func repeatTap(_ name: String, _ element: XCUIElement, reaching next: XCUIElement, back: () -> Void) {
    let end = Date().addingTimeInterval(300)
    var taps = 0
    var lost: [String] = []
    while Date() < end {
      if next.exists { back() }
      guard element.waitForExistence(timeout: 60) else {
        lost.append("missing")
        break
      }
      taps += 1
      element.tap()
      if !next.waitForExistence(timeout: 10) { lost.append(Date().ISO8601Format()) }
    }
    XCTFail("PROBE \(name): \(lost.count) of \(taps) lost at \(lost)")
  }
}
