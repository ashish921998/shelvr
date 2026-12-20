import XCTest

extension XCUIApplication {
  @discardableResult
  func expect(
    _ element: XCUIElement, _ what: String, timeout: TimeInterval = 30,
    file: StaticString = #filePath, line: UInt = #line
  ) -> XCUIElement {
    if !element.waitForExistence(timeout: timeout) {
      XCTFail("Expected \(what) within \(Int(timeout))s. On screen instead: \(onScreen)", file: file, line: line)
    }
    return element
  }

  func expectGone(
    _ element: XCUIElement, _ what: String, timeout: TimeInterval = 30,
    file: StaticString = #filePath, line: UInt = #line
  ) {
    let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: element)
    if XCTWaiter().wait(for: [gone], timeout: timeout) != .completed {
      XCTFail("Expected \(what) to go away within \(Int(timeout))s. On screen: \(onScreen)", file: file, line: line)
    }
  }

  private var onScreen: String {
    let buttons = self.buttons.allElementsBoundByIndex.prefix(25).map(\.label)
    let texts = staticTexts.allElementsBoundByIndex.prefix(25).map(\.label)
    return "buttons \(buttons), texts \(texts)"
  }
}
