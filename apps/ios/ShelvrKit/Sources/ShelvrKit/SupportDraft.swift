import Foundation

public struct SupportDraft: Sendable {
  public var text = "" {
    didSet { if text != oldValue { revision = UUID() } }
  }
  public private(set) var revision = UUID()

  public init() {}

  public mutating func acknowledge(_ sentRevision: UUID) {
    if revision == sentRevision { text = "" }
  }
}
