import XCTest

extension XCUIApplication {
  @discardableResult
  func expect(
    _ element: XCUIElement, _ what: String, timeout: TimeInterval = 90,
    file: StaticString = #filePath, line: UInt = #line
  ) -> XCUIElement {
    if !element.exists && !element.waitForExistence(timeout: timeout) {
      XCTFail("Expected \(what) within \(Int(timeout))s. On screen instead: \(onScreen)", file: file, line: line)
    }
    return element
  }

  func tap(
    _ element: XCUIElement, _ what: String, until next: XCUIElement, exists: Bool = true,
    file: StaticString = #filePath, line: UInt = #line
  ) {
    expect(element, what, file: file, line: line).tap()
    if next.exists == exists { return }
    let settled = XCTNSPredicateExpectation(
      predicate: NSPredicate(format: "exists == %@", NSNumber(value: exists)), object: next)
    guard XCTWaiter().wait(for: [settled], timeout: 20) != .completed,
      element.exists, element.isHittable, element.isEnabled
    else { return }
    XCTContext.runActivity(named: "Tap \(what) again, because the first tap changed nothing") { _ in
      element.tap()
    }
  }

  func expectGone(
    _ element: XCUIElement, _ what: String, timeout: TimeInterval = 30,
    file: StaticString = #filePath, line: UInt = #line
  ) {
    guard element.exists else { return }
    let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: element)
    if XCTWaiter().wait(for: [gone], timeout: timeout) != .completed {
      XCTFail("Expected \(what) to go away within \(Int(timeout))s. On screen: \(onScreen)", file: file, line: line)
    }
  }

  @discardableResult
  func scrollTo(
    _ element: XCUIElement, _ what: String, swipes: Int = 8,
    file: StaticString = #filePath, line: UInt = #line
  ) -> XCUIElement {
    for _ in 0..<swipes {
      if (element.exists || element.waitForExistence(timeout: 2)) && element.isHittable { return element }
      swipeUp()
    }
    return expect(element, what, timeout: 5, file: file, line: line)
  }

  private var onScreen: String {
    let buttons = self.buttons.allElementsBoundByIndex.prefix(25).map(\.label)
    let texts = staticTexts.allElementsBoundByIndex.prefix(25).map(\.label)
    return "buttons \(buttons), texts \(texts)"
  }
}
