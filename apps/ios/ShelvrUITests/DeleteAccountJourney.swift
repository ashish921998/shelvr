import XCTest

@MainActor
final class DeleteAccountJourney: XCTestCase {
  override func setUp() async throws {
    continueAfterFailure = false
  }

  func testDeletingTheAccountReturnsToTheSignedOutStart() {
    let app = Launch.app(seed: true)
    Launch.signInAnonymously(app)

    app.expect(app.buttons["Library"], "Home with the seeded saves").tap()
    app.expect(app.buttons["Profile"], "the Profile button").tap()
    app.expect(app.buttons["Settings"], "the Settings row").tap()
    app.expect(app.buttons["Delete account"], "the Delete account row").tap()

    let alert = app.alerts["Delete account?"]
    app.expect(alert, "the delete confirmation")
    alert.buttons["Delete account"].tap()

    app.expect(app.buttons["Continue with Apple"], "the sign-in screen after deleting")
    app.expect(app.buttons["Continue without an account"], "the anonymous sign-in on the signed-out start")
    app.expectGone(app.buttons["Library"], "the Library button once signed out", timeout: 5)
  }
}
