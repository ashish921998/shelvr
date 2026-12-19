import Foundation
import Testing
@testable import ShelvrKit

@Test func inviteRedeemRowShowsOnlyBeforeTheDeadline() {
  let state = InviteState(code: nil, redeemUntil: 2_000_000, earnedMonths: 0, pendingFriends: 0, yearlyCap: 3, claimsCountUntil: [])
  #expect(state.canRedeem(at: Date(timeIntervalSince1970: 1_999)))
  #expect(!state.canRedeem(at: Date(timeIntervalSince1970: 2_000)))
  #expect(!InviteState(code: nil, redeemUntil: nil, earnedMonths: 0, pendingFriends: 0, yearlyCap: 3, claimsCountUntil: []).canRedeem(at: .now))
}

@Test func inviteRedeemRowKnowsWhenItCloses() {
  let state = InviteState(code: nil, redeemUntil: 2_000_000, earnedMonths: 0, pendingFriends: 0, yearlyCap: 3, claimsCountUntil: [])
  #expect(state.secondsUntilRedeemCloses(at: Date(timeIntervalSince1970: 1_500)) == 500)
  #expect(state.secondsUntilRedeemCloses(at: Date(timeIntervalSince1970: 2_000)) == nil)
  #expect(InviteState(code: nil, redeemUntil: nil, earnedMonths: 0, pendingFriends: 0, yearlyCap: 3, claimsCountUntil: []).secondsUntilRedeemCloses(at: .now) == nil)
}

@Test func inviteStatusesDecodeAndMapToCopyKeys() throws {
  let all = ["applied", "not_found", "own_code", "already_redeemed", "too_late", "try_later", "unavailable"]
  let keys = try all.map { raw in
    try JSONDecoder().decode(InviteRedeemResult.self, from: Data(#"{"status":"\#(raw)"}"#.utf8)).status.copyKey
  }
  #expect(keys == ["friendInvite.applied", "friendInvite.notFound", "friendInvite.ownCode",
    "friendInvite.alreadyRedeemed", "friendInvite.tooLate", "friendInvite.tryLater", "friendInvite.unavailable"])
}

@Test func everyRedeemOutcomeMapsToOneAttempt() throws {
  func attempt(_ raw: String) throws -> RedeemAttempt {
    .settled(try JSONDecoder().decode(InviteRedeemResult.self, from: Data(#"{"status":"\#(raw)"}"#.utf8)).status)
  }
  #expect(try attempt("applied") == .applied)
  #expect(try attempt("applied").copyKey == "friendInvite.applied")
  #expect(try attempt("too_late") == .failed(copyKey: "friendInvite.tooLate"))
  #expect(try attempt("from_the_future") == .failed(copyKey: "friendInvite.unavailable"))
  #expect(RedeemAttempt.networkFailure.copyKey == "friendInvite.redeemFailed")
  #expect(RedeemAttempt.idle.copyKey == nil && RedeemAttempt.sending.copyKey == nil)
}

@Test func inviteLinkUsesTheCode() {
  #expect(InviteLink.url(code: "ABC123").absoluteString == "https://tryshelvr.app/invite/ABC123")
}

@Test func createInviteResultDecodesTheCode() throws {
  let result = try JSONDecoder().decode(InviteCreateResult.self, from: Data(#"{"code":"AB2CDE3F"}"#.utf8))
  #expect(result.code == "AB2CDE3F")
}

private let slotClock = Date(timeIntervalSince1970: 1_000_000)

private func slotState(pending: Int, claimed: Int, expired: Int = 0) -> [InviteSlot] {
  let now = slotClock.timeIntervalSince1970 * 1000
  let counting = Array(repeating: now + 1, count: claimed) + Array(repeating: now - 1, count: expired)
  return InviteState(code: nil, redeemUntil: nil, earnedMonths: claimed, pendingFriends: pending, yearlyCap: 3, claimsCountUntil: counting)
    .slots(at: slotClock)
}

@Test func inviteSlotsFillClaimedThenWaitingThenOpen() {
  #expect(slotState(pending: 0, claimed: 0) == [.open, .open, .open])
  #expect(slotState(pending: 1, claimed: 1) == [.claimed, .waiting, .open])
  #expect(slotState(pending: 5, claimed: 1) == [.claimed, .waiting, .waiting])
  #expect(slotState(pending: 2, claimed: 3) == [.claimed, .claimed, .claimed])
  #expect(slotState(pending: 0, claimed: 9) == [.claimed, .claimed, .claimed])
  #expect(slotState(pending: 0, claimed: 1, expired: 2) == [.claimed, .open, .open])
}

private func audience(goal: String?, style: FirstPlan.Style? = nil, party: FirstPlan.Party? = nil) -> InviteAudience {
  var progress = OnboardingProgress()
  progress.goals = goal.map { [$0] } ?? []
  progress.style = style
  progress.party = party
  return InviteAudience(plan: FirstPlan(progress))
}

@Test func inviteAudienceFollowsTheOnboardingPlan() {
  #expect(InviteAudience(plan: nil) == .anyone)
  #expect(audience(goal: "date", style: .dinner) == .partner)
  #expect(audience(goal: "date") == .partner)
  #expect(audience(goal: "travel", party: .couple) == .tripPartner)
  #expect(audience(goal: "travel", party: .friends) == .crew)
  #expect(audience(goal: "travel", party: .family) == .family)
  #expect(audience(goal: "travel", party: .solo) == .anyone)
  #expect(audience(goal: "travel") == .anyone)
}

@Test func everyInviteAudienceKeyIsInTheEnglishCatalog() throws {
  let english = try #require(
    try JSONSerialization.jsonObject(with: Data(contentsOf: CopyTests.locales.appending(path: "en.json")))
      as? [String: Any])
  for audience in InviteAudience.allCases {
    let keys = audience.copyKeys
    for key in [keys.title, keys.body, keys.share, keys.shareMessage] {
      #expect(english[key] != nil, "\(audience) uses missing key \(key)")
    }
  }
}

@Test func inviteOfferShowsOnceWhenDueAndLoaded() {
  var offer = InviteOfferState()
  let notDue = offer.present(isDue: false, loaded: true)
  let stillLoading = offer.present(isDue: true, loaded: false)
  #expect(!notDue && !stillLoading && !offer.offered)
  let loaded = offer.present(isDue: true, loaded: true)
  #expect(loaded && offer.offered)
  let again = offer.present(isDue: true, loaded: true)
  #expect(!again)
}
