import Foundation

public enum ReviewPrompt {
  public static let readySaves = 3
  public static let settle: Duration = .milliseconds(1500)
  public static let promptedKey = "shelvr.review.prompted"

  public static func readyCount(_ saves: [LibrarySave]) -> Int? {
    guard !saves.contains(where: { $0.status == "processing" }) else { return nil }
    let ready = saves.filter { $0.status == "ready" && $0.fixtureKey == nil }.count
    return ready >= readySaves ? ready : nil
  }

  public static func returnedFromSave(from previous: [AppLink], to next: [AppLink]) -> Bool {
    next.isEmpty && ["item", "spots"].contains(previous.last?.path.first)
  }
}
