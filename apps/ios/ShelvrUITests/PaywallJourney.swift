import XCTest

@MainActor
final class PaywallJourney: XCTestCase {
  override func setUp() async throws {
    continueAfterFailure = false
  }

  func testAccountWithoutProIsGatedSeesPlansAndReachesThePurchaseSheet() {
    let app = Launch.app(free: true)
    Launch.signInAnonymously(app)

    app.expect(app.staticTexts["Pick a plan to open Shelvr"], "the plan gate for an account without Pro")
    app.expectGone(app.buttons["Library"], "the Library tab behind the gate", timeout: 5)
    app.expect(app.buttons["See plans"], "the See plans button").tap()

    app.expect(app.buttons["Continue"], "the first paywall step, loaded from RevenueCat", timeout: 90).tap()
    app.expect(app.buttons["Continue"], "the second paywall step").tap()
    let timelineButton = app.buttons.matching(identifier: "See plans").element(boundBy: 0)
    app.expect(timelineButton, "the trial timeline's See plans button").tap()

    app.expect(app.staticTexts["Yearly"], "the yearly plan on the paywall")
    app.expect(app.staticTexts["Weekly"], "the weekly plan on the paywall")
    app.expect(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Try '")).firstMatch, "the trial button").tap()

    app.expect(app.staticTexts["Test Store Purchase"], "the Test Store purchase sheet")
    app.buttons["Cancel"].tap()
    app.expectGone(app.staticTexts["Test Store Purchase"], "the purchase sheet after Cancel")
    app.expect(app.staticTexts["Yearly"], "the paywall again after cancelling")
  }
}
