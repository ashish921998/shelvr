import Foundation
import Testing

struct ResubscribeGuardTests {
  static var directSubscribe: Regex<Substring> { /\bsubscribe\s*\(\s*to\s*:/.wordBoundaryKind(.simple) }

  @Test(arguments: ["client.subscribe(to: name)", "client.subscribe (to: name)", "client.subscribe(to : name)", "client.subscribe(\n  to: name)", "subscribe(to: name)"])
  func guardMatchesEverySpelling(_ call: String) {
    #expect(call.contains(Self.directSubscribe))
  }

  @Test func noSourceSubscribesToConvexOutsideResubscribing() throws {
    let ios = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../..").standardized
    var offenders: [String] = []
    for dir in ["Shelvr", "ShareExtension", "RecentSavesWidget", "ShelvrKit/Sources"] {
      let files = try #require(FileManager.default.enumerator(at: ios.appending(path: dir), includingPropertiesForKeys: nil))
        .compactMap { $0 as? URL }.filter { $0.pathExtension == "swift" && $0.lastPathComponent != "Resubscribing.swift" }
      #expect(files.isEmpty == false)
      for file in files where try String(contentsOf: file, encoding: .utf8).contains(Self.directSubscribe) {
        offenders.append(file.lastPathComponent)
      }
    }
    #expect(offenders.isEmpty, "\(offenders) call subscribe(to:), which drops a first value that arrives early (convex-swift 0.8.2): use Backend.query")
  }
}
