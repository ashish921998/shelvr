import Foundation
import Testing
@testable import ShelvrKit

@MainActor
struct AccountDeletionTests {
  @Test func repeatedDeletionAndSignOutWaitForOneAcceptedDeletion() async throws {
    let suite = UUID().uuidString
    let defaults = try #require(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let deletion = AccountDeletion()
    let started = Gate(), finish = Gate(), joined = Gate(), waiting = Gate()
    var events: [String] = []
    let first = Task {
      try await deletion.perform(account: "deleted", defaults: defaults) {
        events.append("request")
        started.open()
        await finish.wait()
      } afterAcceptance: { events.append("cleared") }
    }
    await started.wait()
    let duplicate = Task {
      joined.open()
      try await deletion.perform(account: nil, defaults: defaults) { events.append("duplicate") }
        afterAcceptance: { events.append("duplicate cleanup") }
    }
    let signOut = Task {
      waiting.open()
      await deletion.wait()
      events.append("sign out")
    }
    await joined.wait(); await waiting.wait()
    #expect(deletion.isRunning)
    #expect(events == ["request"])
    finish.open()
    try await first.value
    try await duplicate.value
    await signOut.value
    #expect(events == ["request", "cleared", "sign out"])
    #expect(!deletion.isRunning)
  }

  @Test func failureKeepsSessionUntilAnAcceptedRetryClearsTheVault() async throws {
    let suite = UUID().uuidString
    let defaults = try #require(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let plan = FirstPlan(OnboardingProgress())
    for account in ["deleted", "other"] {
      try plan.keep(for: account, defaults: defaults)
      defaults.set("miami", forKey: StarterCity.key(account))
      defaults.set(Data([1]), forKey: WelcomeHandoff.progressKey(account))
      defaults.set(Data([2]), forKey: OnboardingHandoff.key(account))
      defaults.set(true, forKey: "swift.onboarded." + account)
    }
    defaults.set("deleted=4", forKey: PassportBadgeRows.key)
    let vault = MemoryVault(tokens("deleted"))
    let session = AuthSession(transport: FakeTransport([]), vault: vault)
    await session.restore()
    let deletion = AccountDeletion()
    do {
      try await deletion.perform(account: "deleted", defaults: defaults) { throw AuthSessionError.signInRefused }
        afterAcceptance: { await session.forgetDeletedAccount() }
      Issue.record("Deletion unexpectedly succeeded")
    } catch {}
    #expect(FirstPlan.kept(for: "deleted", defaults: defaults) == plan)
    #expect(defaults.string(forKey: StarterCity.key("deleted")) == "miami")
    #expect(await session.isSignedIn)
    #expect(vault.tokens != nil)
    #expect(!deletion.isRunning)
    try await deletion.perform(account: "deleted", defaults: defaults) {} afterAcceptance: { await session.forgetDeletedAccount() }
    #expect(await !session.isSignedIn)
    #expect(vault.tokens == nil)
    #expect(FirstPlan.kept(for: "deleted", defaults: defaults) == nil)
    #expect(defaults.string(forKey: StarterCity.key("deleted")) == nil)
    #expect(defaults.data(forKey: WelcomeHandoff.progressKey("deleted")) == nil)
    #expect(defaults.data(forKey: OnboardingHandoff.key("deleted")) == nil)
    #expect(!defaults.bool(forKey: "swift.onboarded.deleted"))
    #expect(defaults.string(forKey: PassportBadgeRows.key) == nil)
    #expect(FirstPlan.kept(for: "other", defaults: defaults) == plan)
    #expect(defaults.string(forKey: StarterCity.key("other")) == "miami")
    #expect(defaults.data(forKey: WelcomeHandoff.progressKey("other")) == Data([1]))
    #expect(defaults.data(forKey: OnboardingHandoff.key("other")) == Data([2]))
    #expect(defaults.bool(forKey: "swift.onboarded.other"))
  }

  @Test func deletionKeepsAnotherAccountsBadgeRows() async throws {
    let suite = UUID().uuidString
    let defaults = try #require(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    defaults.set("other=4", forKey: PassportBadgeRows.key)
    try await AccountDeletion().perform(account: "deleted", defaults: defaults) {} afterAcceptance: {}
    #expect(defaults.string(forKey: PassportBadgeRows.key) == "other=4")
  }
}
