import XCTest

@MainActor
enum Launch {
  static func app(seed: Bool = false, free: Bool = false, onboarding: Bool = false) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["-ShelvrE2EReset"]
    if !onboarding { app.launchArguments.append("-ShelvrE2ESkipOnboarding") }
    if seed { app.launchArguments.append("-ShelvrE2ESeed") }
    if free { app.launchArguments.append("-ShelvrE2EFree") }
    app.launch()
    return app
  }

  static func signInAnonymously(_ app: XCUIApplication) {
    app.expect(app.buttons["Already have an account? Sign in"], "the sign-in link on the first screen").tap()
    app.expect(app.buttons["Continue without account"], "the debug anonymous sign-in button").tap()
  }
}
