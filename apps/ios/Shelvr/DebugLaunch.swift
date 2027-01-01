import Foundation
import OSLog
import ObjectiveC
import ShelvrKit
import UIKit

enum DebugLaunch {
  private struct Seeded: Decodable { let items: Double }

  #if DEBUG
  private static let e2eBundle = "app.shelvr.save.e2e"

  private static func has(_ argument: String) -> Bool {
    ProcessInfo.processInfo.arguments.contains(argument)
  }

  static func prepare() {
    let requested = ProcessInfo.processInfo.arguments.contains { $0.hasPrefix("-ShelvrE2E") }
    guard requested else { return }
    let bundle = Bundle.main.bundleIdentifier
    let host = AppEnvironment.current.convexURL.host()
    guard bundle == e2eBundle, host == "127.0.0.1" else {
      fatalError("E2E launches run only as \(e2eBundle) against a local backend. Use pnpm e2e:ios.")
    }
    guard has("-ShelvrE2EReset"), let bundle else { return }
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

@MainActor
enum Probe {
  static let on = ProcessInfo.processInfo.arguments.contains("-ShelvrE2EProbe")
  static let still = ProcessInfo.processInfo.arguments.contains("-ShelvrE2EProbeStill")
  private static let logger = Logger(subsystem: "probe", category: "tap")
  private static var last = ProcessInfo.processInfo.systemUptime

  static func log(_ text: String) {
    if on { logger.notice("\(text, privacy: .public)") }
  }

  static func install() {
    guard on,
      let original = class_getInstanceMethod(UIWindow.self, #selector(UIWindow.sendEvent(_:))),
      let probe = class_getInstanceMethod(UIWindow.self, #selector(UIWindow.probeSendEvent(_:)))
    else { return }
    method_exchangeImplementations(original, probe)
    log("installed still=\(still)")
    Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { _ in
      MainActor.assumeIsolated { beat() }
    }
  }

  private static func beat() {
    let now = ProcessInfo.processInfo.systemUptime
    if now - last > 0.5 { log("stall ms=\(Int((now - last) * 1000))") }
    last = now
  }
}

extension UIWindow {
  @objc func probeSendEvent(_ event: UIEvent) {
    let touches = Array(event.allTouches ?? [])
    for touch in touches where touch.phase != .stationary {
      let lag = Int((ProcessInfo.processInfo.systemUptime - touch.timestamp) * 1000)
      let view = touch.view.map { String(describing: type(of: $0)) } ?? "nil"
      Probe.log("touch phase=\(touch.phase.rawValue) lag=\(lag) view=\(view)")
    }
    let recognizers = touches.flatMap { $0.gestureRecognizers ?? [] }
    probeSendEvent(event)
    for recognizer in recognizers where recognizer.state != .possible {
      let name = String(describing: type(of: recognizer))
      Probe.log("gesture \(name) state=\(recognizer.state.rawValue)")
    }
  }
}
