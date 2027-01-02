import Foundation
import ShelvrKit

enum DebugLaunch {
  private struct Seeded: Decodable { let items: Double }

  #if DEBUG
  private static let e2eBundle = "app.shelvr.save.e2e"

  private static func has(_ argument: String) -> Bool {
    ProcessInfo.processInfo.arguments.contains(argument)
  }

  static var resetsAppData: Bool { has("-ShelvrE2EReset") }
  static var stalledWelcomeOffer: Bool { has("-ShelvrE2EStalledWelcomeOffer") }
  static var localWelcomeOffer: Bool { has("-ShelvrE2ELocalWelcomeOffer") }

  static func prepare() {
    let requested = ProcessInfo.processInfo.arguments.contains { $0.hasPrefix("-ShelvrE2E") }
    guard requested else { return }
    let bundle = Bundle.main.bundleIdentifier
    let host = AppEnvironment.current.convexURL.host()
    guard bundle == e2eBundle, host == "127.0.0.1" else {
      fatalError("E2E launches run only as \(e2eBundle) against a local backend. Use pnpm e2e:ios.")
    }
    guard resetsAppData, let bundle else { return }
    KeychainTokenVault().write(nil)
    UserDefaults.standard.removePersistentDomain(forName: bundle)
  }

  static var startsSignedIn: Bool { has("-ShelvrE2ESignIn") }

  @MainActor static func signIn(_ backend: Backend) async {
    guard startsSignedIn else { return }
    do { try await backend.signIn(.anonymous) } catch { fatalError("E2E sign-in failed: \(error)") }
    guard backend.status == .signedIn else { fatalError("E2E sign-in ended \(backend.status)") }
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
  static let startsSignedIn = false
  static func prepare() {}
  @MainActor static func signIn(_ backend: Backend) async {}
  static func skipOnboarding(for account: String) {}
  @MainActor static func seed(_ backend: Backend) async {}
  #endif
}
