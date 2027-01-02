import XCTest

@MainActor
func capture(_ name: String, file: StaticString = #filePath, line: UInt = #line, whenReady: () -> Void = {}) {
  guard let folder = ProcessInfo.processInfo.environment["JOURNEY_SCREENSHOTS"], !folder.isEmpty else { return }
  whenReady()
  let image = settledScreen()
  XCTAssertNoThrow(
    try image.write(to: URL(filePath: folder).appending(path: "\(name).png")),
    "Could not keep the \(name) screenshot", file: file, line: line)
}

@MainActor
private func settledScreen(checks: Int = 10) -> Data {
  var screen = XCUIScreen.main.screenshot().pngRepresentation
  for _ in 0..<checks {
    RunLoop.current.run(until: .now.addingTimeInterval(0.5))
    let next = XCUIScreen.main.screenshot().pngRepresentation
    if next == screen { break }
    screen = next
  }
  return screen
}
