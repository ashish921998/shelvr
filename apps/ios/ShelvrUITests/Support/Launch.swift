import XCTest

@MainActor
enum Launch {
  private static let signIn = "Already have an account? Sign in"

  enum WelcomeOffer { case local, live, stalled }

  static let liveWelcomeOffer = ProcessInfo.processInfo.environment["SHELVR_LIVE_WELCOME_OFFER"] == "1"

  private static func clean(seed: Bool = false, free: Bool = false, welcomeOffer: WelcomeOffer? = nil) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["-ShelvrE2EReset", "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
    switch welcomeOffer {
    case nil: app.launchArguments.append("-ShelvrE2ESkipOnboarding")
    case .local: app.launchArguments.append("-ShelvrE2ELocalWelcomeOffer")
    case .stalled: app.launchArguments.append("-ShelvrE2EStalledWelcomeOffer")
    case .live: break
    }
    if seed { app.launchArguments.append("-ShelvrE2ESeed") }
    if free { app.launchArguments.append("-ShelvrE2EFree") }
    return app
  }

  static func signedIn(seed: Bool = false, free: Bool = false) -> XCUIApplication {
    let app = clean(seed: seed, free: free)
    app.launchArguments.append("-ShelvrE2ESignIn")
    app.launch()
    app.expect(app.buttons["Profile"], "the signed-in app")
    return app
  }

  static func app(seed: Bool = false, welcomeOffer: WelcomeOffer? = nil) -> XCUIApplication {
    let app = clean(seed: seed, welcomeOffer: welcomeOffer)
    app.launch()
    let intro = app.buttons["Skip intro"]
    let first = app.buttons[welcomeOffer != nil ? "Get started" : signIn]
    if !first.exists && (intro.exists || intro.waitForExistence(timeout: 5)) {
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    }
    app.expectGone(intro, "the welcome intro after skipping it")
    XCTAssertTrue(first.wait(for: \.isHittable, toEqual: true, timeout: 90), "Expected the first button to accept a tap")
    return app
  }

  static func signInAnonymously(_ app: XCUIApplication) {
    let anonymous = app.buttons["Continue without an account"]
    app.tap(app.buttons[signIn], "the sign-in link on the first screen", until: anonymous)
    app.tap(anonymous, "the debug anonymous sign-in button", until: app.buttons["Profile"])
  }
}
