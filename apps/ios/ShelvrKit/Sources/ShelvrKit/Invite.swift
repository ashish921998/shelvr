import Foundation

public nonisolated struct InviteState: Decodable, Equatable, Sendable {
  public let code: String?
  public let redeemUntil: Double?
  public let earnedMonths: Int
  public let pendingFriends: Int
  public let yearlyCap: Int
  public let claimsCountUntil: [Double]

  public init(
    code: String?, redeemUntil: Double?, earnedMonths: Int, pendingFriends: Int,
    yearlyCap: Int, claimsCountUntil: [Double]
  ) {
    self.code = code
    self.redeemUntil = redeemUntil
    self.earnedMonths = earnedMonths
    self.pendingFriends = pendingFriends
    self.yearlyCap = yearlyCap
    self.claimsCountUntil = claimsCountUntil
  }

  public func claimed(at date: Date) -> Int {
    min(claimsCountUntil.filter { $0 > date.timeIntervalSince1970 * 1000 }.count, yearlyCap)
  }

  public func slots(at date: Date) -> [InviteSlot] {
    let claimed = claimed(at: date)
    let waiting = min(pendingFriends, yearlyCap - claimed)
    return Array(repeating: .claimed, count: claimed)
      + Array(repeating: .waiting, count: waiting)
      + Array(repeating: .open, count: yearlyCap - claimed - waiting)
  }

  public func canRedeem(at date: Date) -> Bool {
    guard let redeemUntil else { return false }
    return date.timeIntervalSince1970 * 1000 < redeemUntil
  }

  public func secondsUntilRedeemCloses(at date: Date) -> TimeInterval? {
    guard canRedeem(at: date), let redeemUntil else { return nil }
    return redeemUntil / 1000 - date.timeIntervalSince1970
  }
}

public nonisolated enum InviteSlot: Equatable, Sendable { case claimed, waiting, open }

public nonisolated enum InviteRedeemStatus: String, Decodable, Sendable {
  case applied
  case notFound = "not_found"
  case ownCode = "own_code"
  case alreadyRedeemed = "already_redeemed"
  case tooLate = "too_late"
  case tryLater = "try_later"
  case unavailable

  public init(from decoder: any Decoder) throws {
    self = try Self(rawValue: decoder.singleValueContainer().decode(String.self)) ?? .unavailable
  }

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

public nonisolated enum RedeemAttempt: Equatable, Sendable {
  case idle, sending, applied
  case failed(copyKey: String)

  public static let networkFailure = RedeemAttempt.failed(copyKey: "friendInvite.redeemFailed")

  public static func settled(_ status: InviteRedeemStatus) -> RedeemAttempt {
    status == .applied ? .applied : .failed(copyKey: status.copyKey)
  }

  public var copyKey: String? {
    switch self {
    case .idle, .sending: nil
    case .applied: InviteRedeemStatus.applied.copyKey
    case let .failed(copyKey): copyKey
    }
  }
}

public nonisolated struct InviteRedeemResult: Decodable, Sendable {
  public let status: InviteRedeemStatus
}

public nonisolated struct InviteCreateResult: Decodable, Sendable {
  public let code: String
}

public nonisolated enum InviteLink {
  public static func url(code: String) -> URL {
    URL(string: "https://tryshelvr.app")!.appending(component: "invite").appending(component: code)
  }
}

public nonisolated struct InviteOfferState: Equatable, Sendable {
  public private(set) var offered = false

  public init() {}

  public mutating func present(isDue: Bool, loaded: Bool) -> Bool {
    guard isDue, loaded, !offered else { return false }
    offered = true
    return true
  }
}

public nonisolated enum InviteAudience: String, CaseIterable, Equatable, Sendable {
  case anyone, partner, tripPartner, crew, family

  public init(plan: FirstPlan?) {
    guard let plan else { self = .anyone; return }
    if !plan.trip { self = .partner; return }
    switch plan.party {
    case .couple: self = .tripPartner
    case .friends: self = .crew
    case .family: self = .family
    case .solo, nil: self = .anyone
    }
  }

  public var copyKeys: (title: String, body: String, share: String, shareMessage: String) {
    switch self {
    case .anyone: ("friendInvite.title", "friendInvite.body", "friendInvite.share", "friendInvite.shareMessage")
    case .partner: ("friendInvite.titlePartner", "friendInvite.bodyPartner", "friendInvite.sharePartner", "friendInvite.shareMessagePartner")
    case .tripPartner: ("friendInvite.titleTripPartner", "friendInvite.bodyPartner", "friendInvite.sharePartner", "friendInvite.shareMessageTripPartner")
    case .crew: ("friendInvite.titleCrew", "friendInvite.bodyCrew", "friendInvite.shareCrew", "friendInvite.shareMessageCrew")
    case .family: ("friendInvite.titleFamily", "friendInvite.bodyFamily", "friendInvite.shareFamily", "friendInvite.shareMessageFamily")
    }
  }
}
