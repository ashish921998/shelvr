import XCTest

@MainActor
final class SignInJourney: XCTestCase {
  override func setUp() async throws {
    continueAfterFailure = false
  }

  func testCleanInstallOnboardsThenSignsInAnonymouslyToHome() {
    let app = Launch.app(onboarding: true)
    func tap(_ label: String, in query: XCUIElementQuery, as what: String) {
      let match = query.matching(NSPredicate(format: "label CONTAINS %@", label)).firstMatch
      app.expect(match, what).tap()
    }

    app.expect(app.buttons["Get started"], "the Get started button on a clean install").tap()
    tap("Date nights", in: app.buttons, as: "the Date nights goal")
    tap("Austin", in: app.buttons, as: "Austin among the cities")
    tap("Coffee", in: app.buttons, as: "the Coffee choice")
    tap("Keep it simple", in: app.buttons, as: "the two-stop choice")
    app.expect(app.staticTexts["Let’s put your saves to use."], "the saves-to-use step")
    app.buttons["Continue"].tap()
    app.expect(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Austin. Great pick.'")).firstMatch, "the Austin echo")
    app.buttons["Continue"].tap()
    app.expect(app.staticTexts["Try saving this reel."], "the practice-share step")
    app.buttons["Skip"].tap()
    app.expect(app.staticTexts["Austin · 3 places"], "the three Austin places")
    app.buttons["Continue"].tap()
    app.expect(app.staticTexts["Don’t miss the places you saved."], "the reminders step")
    app.buttons["Skip"].tap()
    app.expect(app.staticTexts["Your date in Austin"], "the first date plan")
    app.buttons["Keep my plan"].tap()

    app.expect(app.buttons["Continue without account"], "the debug anonymous sign-in button").tap()
    app.expect(app.buttons["Open my map"], "the signed-in plan summary").tap()

    app.expect(app.buttons["Add"], "the Add button on Home")
    app.expect(app.buttons["Library"], "the Library button on Home")
    app.buttons["Profile"].tap()
    app.expect(app.staticTexts["Signed in"], "the Profile row for the signed-in account")
  }
}
