import Foundation
import Testing
@testable import ShelvrKit

@Test func planAccessUsesTheServerExpiryInMilliseconds() {
  let date = Date(timeIntervalSince1970: 10)
  let pro = ServerPlan(status: "pro", expiresAt: 10000)
  #expect(pro.accessExpiry == date)
  #expect(pro.active(at: date.addingTimeInterval(-0.001)))
  #expect(!pro.active(at: date))
  #expect(ServerPlan(status: "trialing", expiresAt: 10001).active(at: date))
  #expect(!ServerPlan(status: "trialing", expiresAt: 9999).active(at: date))
  #expect(!ServerPlan(status: "pro", expiresAt: nil).active(at: date))
  #expect(!ServerPlan(status: "none", expiresAt: 10001).active(at: date))
}

@Test func lifetimeAccessIgnoresAnyStoredExpiry() {
  #expect(ServerPlan(status: "lifetime", expiresAt: nil).entitled)
  let plan = ServerPlan(status: "lifetime", expiresAt: 1)
  #expect(plan.entitled)
  #expect(plan.accessExpiry == nil)
}
