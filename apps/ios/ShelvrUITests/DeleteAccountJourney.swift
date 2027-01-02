import XCTest

@MainActor
final class DeleteAccountJourney: XCTestCase {
  override func setUp() async throws {
    continueAfterFailure = false
  }

  func testDeletingTheAccountReturnsToTheSignedOutStart() {
    let app = Launch.app(seed: true)
    Launch.signInAnonymously(app)

    let alert = app.alerts["Delete account?"]
    app.tap(app.buttons["Library"], "Home with the seeded saves", until: app.buttons["Collections"])
    app.tap(app.buttons["Profile"], "the Profile button", until: app.buttons["Settings"])
    app.tap(app.buttons["Settings"], "the Settings row", until: app.buttons["Delete account"])
    capture("settings")
    app.tap(app.buttons["Delete account"], "the Delete account row", until: alert)
    app.tap(alert.buttons["Delete account"], "the delete confirmation", until: app.buttons["Continue with Apple"])

    app.expect(app.buttons["Continue with Apple"], "the sign-in screen after deleting")
    app.expect(app.buttons["Continue without an account"], "the anonymous sign-in on the signed-out start")
    app.expectGone(app.buttons["Library"], "the Library button once signed out", timeout: 5)
    capture("sign-in")
  }
}
