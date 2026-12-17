import Foundation

public nonisolated struct InviteState: Decodable, Equatable, Sendable {
  public let code: String?
  public let redeemUntil: Double?
  public let earnedMonths: Int
  public let pendingFriends: Int

  public init(code: String?, redeemUntil: Double?, earnedMonths: Int, pendingFriends: Int) {
    self.code = code
    self.redeemUntil = redeemUntil
    self.earnedMonths = earnedMonths
    self.pendingFriends = pendingFriends
  }

  public func canRedeem(at date: Date) -> Bool {
    guard let redeemUntil else { return false }
    return date.timeIntervalSince1970 * 1000 < redeemUntil
  }
}

public nonisolated struct InviteCode: Decodable, Equatable, Sendable {
  public let code: String
}

public nonisolated enum InviteRedeemStatus: String, Decodable, Sendable {
  case applied
  case notFound = "not_found"
  case ownCode = "own_code"
  case alreadyRedeemed = "already_redeemed"
  case tooLate = "too_late"
  case tryLater = "try_later"
  case unavailable

  public var copyKey: String {
    switch self {
    case .applied: "friendInvite.applied"
    case .notFound: "friendInvite.notFound"
    case .ownCode: "friendInvite.ownCode"
    case .alreadyRedeemed: "friendInvite.alreadyRedeemed"
    case .tooLate: "friendInvite.tooLate"
    case .tryLater: "friendInvite.tryLater"
    case .unavailable: "friendInvite.unavailable"
    }
  }
}

public nonisolated struct InviteRedeemResult: Decodable, Sendable {
  public let status: InviteRedeemStatus
}

public nonisolated enum InviteLink {
  public static func url(code: String) -> URL? {
    URL(string: "https://tryshelvr.app/invite/\(code)")
  }
}
