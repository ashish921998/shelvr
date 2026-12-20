import Foundation
import ShelvrKit

enum DebugLaunch {
  private struct Seeded: Decodable { let items: Double }

  #if DEBUG
  private static func has(_ argument: String) -> Bool {
    ProcessInfo.processInfo.arguments.contains(argument)
  }

  static func prepare() {
    guard has("-ShelvrE2EReset"), let bundle = Bundle.main.bundleIdentifier else { return }
    KeychainTokenVault().write(nil)
    UserDefaults.standard.removePersistentDomain(forName: bundle)
  }

  static func skipOnboarding(for account: String) {
    if has("-ShelvrE2ESkipOnboarding") { UserDefaults.standard.set(true, forKey: "swift.onboarded." + account) }
  }

  @MainActor static func seed(_ backend: Backend) async {
    let free = has("-ShelvrE2EFree")
    guard has("-ShelvrE2ESeed") || free else { return }
    let _: Seeded? = try? await backend.client.mutation("devFixtures:resetCurrentUser")
    if free { let _: Seeded? = try? await backend.client.mutation("devFixtures:lapseProForE2e") }
  }
  #else
  static func prepare() {}
  static func skipOnboarding(for account: String) {}
  @MainActor static func seed(_ backend: Backend) async {}
  #endif
}
