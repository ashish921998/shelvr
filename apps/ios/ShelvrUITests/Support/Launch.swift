import XCTest

@MainActor
enum Launch {
  static func app(seed: Bool = false, free: Bool = false, onboarding: Bool = false) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["-ShelvrE2EReset", "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
    if !onboarding { app.launchArguments.append("-ShelvrE2ESkipOnboarding") }
    if seed { app.launchArguments.append("-ShelvrE2ESeed") }
    if free { app.launchArguments.append("-ShelvrE2EFree") }
    app.launch()
    let intro = app.buttons["Skip intro"]
    if !app.buttons["Get started"].exists && (intro.exists || intro.waitForExistence(timeout: 5)) {
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    }
    app.expectGone(intro, "the welcome intro after skipping it")
    return app
  }

  static func signInAnonymously(_ app: XCUIApplication) {
    let anonymous = app.buttons["Continue without an account"]
    app.tap(app.buttons["Already have an account? Sign in"], "the sign-in link on the first screen", until: anonymous)
    app.tap(anonymous, "the debug anonymous sign-in button", until: app.buttons["Profile"])
  }
}
