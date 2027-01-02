import XCTest

@MainActor
final class SignInJourney: XCTestCase {
  override func setUp() async throws {
    continueAfterFailure = false
  }

  func testCleanInstallOnboardsThenSignsInAnonymouslyToHome() {
    let app = Launch.app(onboarding: true)
    func choice(_ label: String) -> XCUIElement {
      app.buttons.matching(NSPredicate(format: "label CONTAINS %@", label)).firstMatch
    }
    let next = app.buttons["Continue"]
    let share = app.staticTexts["Try sharing a reel"]
    let spots = app.staticTexts["Spots from a reel in Austin"]
    let plan = app.staticTexts["Your date in Austin"]
    let closeOffer = app.buttons[Launch.liveWelcomeOffer ? "Close" : "e2e.welcomeOffer.close"]
    let anonymous = app.buttons["Continue without an account"]
    let summary = app.buttons["Open my map"]

    capture("welcome")
    app.tap(app.buttons["Get started"], "the Get started button on a clean install", until: choice("Date nights"))
    app.tap(choice("Date nights"), "the Date nights goal", until: choice("Austin"))
    app.tap(choice("Austin"), "Austin among the cities", until: choice("Coffee"))
    app.tap(choice("Coffee"), "the Coffee choice", until: app.buttons.matching(NSPredicate(format: "label == 'Continue' AND enabled == true")).firstMatch)
    app.tap(next, "the Continue button after the Coffee choice", until: choice("Keep it simple"))
    app.tap(choice("Keep it simple"), "the two-stop choice", until: share)
    app.expect(share, "the practice-share step")
    capture("onboarding-share-a-reel")
    app.tap(app.buttons["Skip"], "the Skip button on the practice share", until: spots)
    app.expect(spots, "the spots read from the practice reel")
    app.tap(app.buttons["Plan a date"], "the Plan a date button", until: plan)
    app.expect(plan, "the first date plan")
    capture("onboarding-first-plan")
    app.tap(next, "the Continue button under the first date plan", until: closeOffer)
    app.tap(closeOffer, "the welcome offer before sign-in", until: anonymous)

    app.tap(anonymous, "the debug anonymous sign-in button", until: summary)
    app.tap(summary, "the signed-in plan summary", until: summary, exists: false)

    app.expect(app.buttons["Add"], "the Add button on Home")
    app.expect(app.buttons["Library"], "the Library button on Home")
    capture("home")
    app.tap(app.buttons["Profile"], "the Profile button", until: app.staticTexts["Signed in"])
    app.expect(app.staticTexts["Signed in"], "the Profile row for the signed-in account")
    capture("profile")
  }
}
