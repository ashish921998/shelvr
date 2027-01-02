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
    capture("plan-gate")
    let trial = app.buttons["See how the trial works"]
    app.tap(app.buttons["See plans"], "the See plans button", until: trial)

    app.tap(trial, "the first paywall step, loaded from RevenueCat", until: app.staticTexts["How your trial works"])
    app.expect(app.staticTexts["How your trial works"], "the trial timeline")
    let timelineButton = app.buttons.matching(identifier: "See plans").element(boundBy: 0)
    app.tap(timelineButton, "the trial timeline's See plans button", until: app.staticTexts["Choose your plan"])

    app.expect(app.staticTexts["Choose your plan"], "the plans step of the paywall")
    app.expect(plan(app, "Yearly"), "the yearly plan on the paywall")
    app.expect(plan(app, "Weekly"), "the weekly plan on the paywall")
    capture("paywall-plans")
    let purchase = app.staticTexts["Test Store Purchase"]
    app.tap(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Try '")).firstMatch, "the trial button", until: purchase)

    app.expect(purchase, "the Test Store purchase sheet")
    app.tap(app.buttons["Cancel"], "the purchase sheet's Cancel button", until: purchase, exists: false)
    app.expectGone(purchase, "the purchase sheet after Cancel")
    app.expect(plan(app, "Yearly"), "the paywall again after cancelling")
  }

  private func plan(_ app: XCUIApplication, _ name: String) -> XCUIElement {
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name + ",")).firstMatch
  }
}
