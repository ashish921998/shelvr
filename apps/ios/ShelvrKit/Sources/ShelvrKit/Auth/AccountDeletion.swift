import Foundation
import Observation

@MainActor @Observable
final class AccountDeletion {
  private var pending: Task<Void, Error>?
  var isRunning: Bool { pending != nil }

  func wait() async { _ = await pending?.result }

  func perform(account: String?, defaults: UserDefaults = .standard, remove: @escaping @MainActor () async throws -> Void,
    afterAcceptance: @escaping @MainActor () async -> Void) async throws {
    if let pending { return try await pending.value }
    guard let account else { throw AuthSessionError.notSignedIn }
    let operation = Task {
      try await remove()
      await afterAcceptance()
      WelcomeHandoff.didLinkPurchase(to: account, defaults: defaults)
      for key in [FirstPlan.key(account), StarterCity.key(account), WelcomeHandoff.progressKey(account),
        WelcomeHandoff.productKey(account), WelcomeHandoff.purchaseKey(account), OnboardingHandoff.key(account), "swift.onboarded." + account] {
        defaults.removeObject(forKey: key)
      }
      if defaults.string(forKey: PassportBadgeRows.key)?.hasPrefix(account + "=") == true {
        defaults.removeObject(forKey: PassportBadgeRows.key)
      }
    }
    pending = operation
    defer { pending = nil }
    try await operation.value
  }
}
