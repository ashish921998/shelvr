import XCTest

@MainActor
final class ShareListJourney: XCTestCase {
  override func setUp() async throws {
    continueAfterFailure = false
  }

  func testSharedListOpensWithItsMemberAndOffersAnInviteLink() {
    let app = Launch.app(seed: true)
    Launch.signInAnonymously(app)

    app.expect(app.buttons["Library"], "the Library button on Home").tap()
    app.expect(app.buttons["Collections"], "the Collections shortcut in the Library").tap()
    app.expect(app.buttons.matching(NSPredicate(format: "label CONTAINS 'Date night spots'")).firstMatch, "the Date night spots list").tap()

    app.expect(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Priya'")).firstMatch, "Priya as a member of the list")
    app.expect(app.buttons["Invite"], "the Invite button").tap()
    app.expect(app.otherElements["ActivityListView"], "the share sheet with the invite link")
  }
}
