import Foundation

public struct ServerPlan: Decodable, Equatable, Sendable {
  public let status: String
  public let expiresAt: Double?

  public var entitled: Bool { active(at: .now) }

  public var accessExpiry: Date? {
    status == "lifetime" ? nil : expiresAt.map { Date(timeIntervalSince1970: $0 / 1000) }
  }

  public func active(at date: Date) -> Bool {
    status == "lifetime" || (["trialing", "pro"].contains(status) && (expiresAt ?? 0) > date.timeIntervalSince1970 * 1000)
  }
}
