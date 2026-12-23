import Foundation

public enum WelcomeHandoff {
  public enum Purpose: String, Sendable { case existing, afterQuestions }
  public static let finishedKey = "swift.finishedWelcome"

  public static func progressKey(_ account: String?) -> String {
    account.map { "swift.onboarding." + $0 } ?? "swift.welcome.progress"
  }

  public static func purchaseKey(_ account: String) -> String {
    "swift.welcome.purchase." + account
  }

  public static func productKey(_ account: String) -> String { purchaseKey(account) + ".product" }

  public static func hasPurchasedProduct(account: String, active: Set<String>, defaults: UserDefaults = .standard) -> Bool {
    guard defaults.bool(forKey: purchaseKey(account)) else { return false }
    guard let expected = defaults.string(forKey: productKey(account)) else { return !active.isEmpty }
    return active.contains(expected)
  }

  private static let ownerKey = "swift.welcome.billingOwner"

  private static func bindPurchase(to account: String, defaults: UserDefaults) {
    guard canSelectBillingAccount(account, defaults: defaults) else { return }
    defaults.set(account, forKey: ownerKey)
    defaults.set(pendingPurchase(defaults)?.welcomeProduct, forKey: productKey(account))
    defaults.set(true, forKey: purchaseKey(account))
  }

  public static func canSelectBillingAccount(_ account: String?, defaults: UserDefaults = .standard) -> Bool {
    guard let owner = defaults.string(forKey: ownerKey) else { return true }
    return owner == account
  }

  public static func didLinkPurchase(to account: String, defaults: UserDefaults = .standard) {
    if defaults.string(forKey: ownerKey) == account { defaults.removeObject(forKey: ownerKey) }
  }

  private static let pendingKey = "swift.welcome.signIn"

  static func stage(_ purpose: Purpose?, subject: String?, defaults: UserDefaults) {
    guard let subject else { defaults.removeObject(forKey: pendingKey); return }
    guard let purpose else {
      defaults.set(["subject": subject], forKey: pendingKey)
      return
    }
    defaults.set(["purpose": purpose.rawValue, "subject": subject], forKey: pendingKey)
  }

  static func consume(subject: String, account: String, defaults: UserDefaults) {
    guard let record = defaults.dictionary(forKey: pendingKey) as? [String: String] else { return }
    defer { defaults.removeObject(forKey: pendingKey) }
    guard record["subject"] == subject else { return }
    guard let raw = record["purpose"], let purpose = Purpose(rawValue: raw) else {
      if pendingPurchase(defaults) != nil {
        bindPurchase(to: account, defaults: defaults)
        defaults.removeObject(forKey: progressKey(nil))
      }
      return
    }
    apply(purpose, to: account, defaults: defaults)
  }

  private static func pendingPurchase(_ defaults: UserDefaults) -> OnboardingProgress? {
    guard let data = defaults.data(forKey: progressKey(nil)),
      let progress = try? JSONDecoder().decode(OnboardingProgress.self, from: data) else { return nil }
    return progress.welcomeOffer == .purchased ? progress : nil
  }

  static func apply(_ purpose: Purpose, to account: String, defaults: UserDefaults) {
    let completed = "swift.onboarded." + account
    let draft = progressKey(nil)
    if pendingPurchase(defaults) != nil {
      bindPurchase(to: account, defaults: defaults)
    }
    switch purpose {
    case .existing:
      defaults.set(true, forKey: completed)
      defaults.set(true, forKey: finishedKey)
      defaults.removeObject(forKey: progressKey(account))
    case .afterQuestions:
      guard let data = defaults.data(forKey: draft) else { break }
      if !defaults.bool(forKey: completed) {
        defaults.set(data, forKey: progressKey(account))
      } else if let progress = try? JSONDecoder().decode(OnboardingProgress.self, from: data),
        progress.step == .summary, progress.awaitingAccountAccess == true {
        try? FirstPlan(progress).keep(for: account, defaults: defaults)
      }
    }
    defaults.removeObject(forKey: draft)
  }
}
