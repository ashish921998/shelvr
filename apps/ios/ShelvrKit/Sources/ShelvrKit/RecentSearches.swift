import Foundation

public struct RecentSearches {
  public private(set) var terms: [String] = []

  public init() {}

  public mutating func remove(_ term: String) { terms.removeAll { $0 == term } }

  public mutating func record(_ input: String) {
    let term = input.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !term.isEmpty else { return }
    terms.removeAll { $0.caseInsensitiveCompare(term) == .orderedSame }
    terms.insert(term, at: 0)
    if terms.count > 3 { terms.removeLast() }
  }
}
