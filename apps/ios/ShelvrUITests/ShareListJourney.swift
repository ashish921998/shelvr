import XCTest

@MainActor
final class ShareListJourney: XCTestCase {
  override func setUp() async throws {
    continueAfterFailure = false
  }

  func testSharedListOpensWithItsMemberAndOffersAnInviteLink() {
    let app = Launch.app(seed: true)
    Launch.signInAnonymously(app)

    let list = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Date night spots'")).firstMatch
    app.tap(app.buttons["Library"], "the Library button on Home", until: app.buttons["Collections"])
    app.tap(app.buttons["Collections"], "the Collections shortcut in the Library", until: list)
    app.tap(list, "the Date night spots list", until: app.buttons["Invite"])

    app.expect(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Priya'")).firstMatch, "Priya as a member of the list")
    capture("shared-list")
    app.tap(app.buttons["Invite"], "the Invite button", until: app.otherElements["ActivityListView"])
    app.expect(app.otherElements["ActivityListView"], "the share sheet with the invite link")
  }
}
