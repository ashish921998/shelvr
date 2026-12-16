import Foundation
import Observation

@MainActor @Observable public final class SupportConversation {
  public struct Turn: Identifiable, Equatable {
    public let id = UUID()
    public let question: String
    public fileprivate(set) var outcome: Outcome = .waiting
  }

  public enum Outcome: Equatable {
    case waiting
    case answer(String)
    case contact
    case failed
  }

  public static let maxLength = 2000
  public static let address = "ashish921998@zohomail.in"
  public static let contactURL = URL(string: "mailto:\(address)?subject=Shelvr%20Support")!

  public var draft = ""
  public private(set) var turns: [Turn] = []
  public var waiting: Bool { turns.last?.outcome == .waiting }
  public var question: String { draft.trimmingCharacters(in: .whitespacesAndNewlines) }
  public var canSend: Bool { !waiting && !question.isEmpty && question.utf16.count <= Self.maxLength }

  public init() {}

  public var history: [String] {
    var pairs: [[String]] = []
    for turn in turns.suffix(3).reversed() {
      guard case let .answer(text) = turn.outcome else { break }
      pairs.append([turn.question, text])
    }
    return pairs.reversed().flatMap { $0 }
  }

  public func begin() -> Turn? {
    guard canSend else { return nil }
    let turn = Turn(question: question)
    draft = ""
    turns.append(turn)
    if turns.count > 50 { turns.removeFirst() }
    return turn
  }

  public func cancel(_ id: UUID) {
    guard let last = turns.last, last.id == id, waiting else { return }
    turns.removeLast()
  }

  public func finish(_ id: UUID, with outcome: Outcome) {
    guard let last = turns.last, last.id == id, waiting else { return }
    turns[turns.count - 1].outcome = outcome
    if outcome == .failed && draft.isEmpty { draft = last.question }
  }
}
