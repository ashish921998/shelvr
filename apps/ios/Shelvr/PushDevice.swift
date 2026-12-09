import ShelvrKit
import SwiftUI
import UserNotifications

@MainActor
final class PushDevice: NSObject, UIApplicationDelegate, nonisolated UNUserNotificationCenterDelegate, nonisolated ObservableObject {
  @Published private(set) var delivery = PushDeliveryState()
  @Published var link: AppLink?
  @Published private(set) var authorizationRevision = 0
  @Published private(set) var blockedSession: UUID?

  func requestAuthorization() async throws -> Bool {
    let center = UNUserNotificationCenter.current()
    let fresh = await center.notificationSettings().authorizationStatus == .notDetermined
    let granted = try await center.requestAuthorization(options: [.alert, .sound, .badge])
    if fresh {
      let status = await center.notificationSettings().authorizationStatus
      Analytics.capture("notification_permission_result", ["outcome": status == .provisional ? "provisional" : granted ? "granted" : "denied"])
    }
    return granted
  }

  func retryEnrollment() {
    if delivery.rotationDeferred { delivery = PushDeliveryState() }
    blockedSession = nil
    authorizationRevision += 1
  }

  func observePhase(_ phase: ScenePhase) {
    if phase == .background { delivery.enteredBackground() }
    if phase == .active, delivery.resumeAfterBackground() { authorizationRevision += 1 }
  }

  func rejectOwnership(for session: UUID) {
    blockedSession = session
    suspendEnrollment()
  }

  private func silence() {
    UIApplication.shared.unregisterForRemoteNotifications()
    UNUserNotificationCenter.current().getDeliveredNotifications { delivered in
      let ids = delivered.map(\.request).filter { !Self.isLocalTrial($0) }.map(\.identifier)
      UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: ids)
    }
  }

  func suspendEnrollment() {
    silence()
    delivery = PushDeliveryState()
  }

  func currentToken(generation: UUID, verified: Set<String>) -> Data? {
    let wasProbing = delivery.isProbing
    if delivery.prepare(generation: generation, verified: verified,
      alreadyRegistered: UIApplication.shared.isRegisteredForRemoteNotifications) { silence() }
    if delivery.token == nil || (wasProbing && delivery.permitsPresentation) {
      UIApplication.shared.registerForRemoteNotifications()
    }
    return delivery.token
  }

  func permitDelivery(_ token: Data, generation: UUID) {
    if delivery.confirm(token, generation: generation) { UIApplication.shared.registerForRemoteNotifications() }
  }

  func application(_ application: UIApplication,
    didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    UNUserNotificationCenter.current().delegate = self
    return true
  }

  func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
    let previouslyDeferred = delivery.rotationDeferred
    if delivery.receive(deviceToken) { silence() }
    if !previouslyDeferred && delivery.rotationDeferred {
      Analytics.failure("notification_apns_token_rotated_on_resume")
    }
  }

  func applicationDidEnterBackground(_ application: UIApplication) {
    if delivery.isProbing { silence() }
  }

  nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification)
    async -> UNNotificationPresentationOptions {
    if Self.isLocalTrial(notification.request) { return [.banner, .list] }
    let registration = PushNotificationOpen.registrationID(in: notification.request.content.userInfo)
    guard await MainActor.run(body: { delivery.permitsPresentation }) else { return [] }
    guard let registration else { return [.banner, .list] }
    return await Self.isOurs(registration) ? [.banner, .list] : []
  }

  private static func isOurs(_ registration: String) async -> Bool {
    let backend = AppEnvironment.sharedBackend
    if backend.status == .starting { await backend.start() }
    guard let bundle = Bundle.main.bundleIdentifier, let installation = try? PushInstallation(bundleID: bundle) else {
      return false
    }
    return await backend.ownsPushRegistration(registration, installSecret: installation.secret)
  }

  private nonisolated static func isLocalTrial(_ request: UNNotificationRequest) -> Bool {
    request.trigger is UNCalendarNotificationTrigger && TrialNotification.Kind(rawValue: request.identifier) != nil
  }

  nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void) {
    defer { completionHandler() }
    guard response.actionIdentifier == UNNotificationDefaultActionIdentifier,
      let opened = PushNotificationOpen(userInfo: response.notification.request.content.userInfo)
    else { return }
    Task { @MainActor in
      if let registration = opened.registrationID, !(await Self.isOurs(registration)) { return }
      Analytics.notificationOpened(opened.properties)
      self.link = opened.link
    }
  }
}

struct PushRegistrationView: ViewModifier {
  @ObservedObject var device: PushDevice
  @Environment(Backend.self) private var backend
  @Environment(\.scenePhase) private var phase
  @Environment(\.copy) private var copy

  private struct Request: Hashable {
    let token: Data?
    let session: UUID
    let active: Bool
    let authorizationRevision: Int
  }

  func body(content: Content) -> some View {
    content.onChange(of: phase) { _, phase in
      device.observePhase(phase)
    }.task(id: Request(token: device.delivery.token, session: backend.sessionGeneration, active: phase == .active,
      authorizationRevision: device.authorizationRevision)) {
      let generation = backend.sessionGeneration
      if backend.status == .signedOut { device.suspendEnrollment() }
      guard backend.status == .signedOut || (phase == .active && device.blockedSession != generation && backend.mayRegisterPush(generation)),
        let bundle = Bundle.main.bundleIdentifier,
        let (installation, verified) = await cleanInstallation(bundle, generation: generation),
        backend.mayRegisterPush(generation) else { return }

      let settings = await UNUserNotificationCenter.current().notificationSettings()
      guard [.authorized, .provisional, .ephemeral].contains(settings.authorizationStatus),
        !Task.isCancelled, backend.mayRegisterPush(generation) else { return }
      var reportedFailure = false
      do {
        try await PushRetry.run(while: { backend.mayRegisterPush(generation) && device.blockedSession != generation && !device.delivery.defersEnrollment(for: generation) }) {
          do {
            try await submit(bundle, installation: installation, verified: verified, generation: generation)
          } catch {
            if !reportedFailure, !Task.isCancelled, backend.mayRegisterPush(generation),
               device.delivery.token != nil, !(error is CancellationError) {
              reportedFailure = true
              Analytics.failure("notification_registration_failed")
            }
            throw error
          }
        }
      } catch {}
    }
  }

  private func submit(_ bundle: String, installation: PushInstallation, verified: Set<String>, generation: UUID) async throws {
    guard let token = device.currentToken(generation: generation, verified: verified) else { throw URLError(.resourceUnavailable) }
    let current = { backend.mayRegisterPush(generation) && device.delivery.token == token }
    let development = Bundle.main.object(forInfoDictionaryKey: "ShelvrAPNsEnvironment") as? String == "development"
    let exchange = ExpoPushRequest(bundleID: bundle, apns: token, installation: installation.id, development: development)
    let expo = try await exchange.exchange()
    try Task.checkCancellation()
    guard current() else { throw CancellationError() }
    do {
      try await backend.registerPush(expo, native: token, exchange: exchange, installation: installation, locale: copy.locale, generation: generation)
    } catch PushRegistrationError.ownedByAnotherAccount {
      if !Task.isCancelled, current() { device.rejectOwnership(for: generation) }
      throw PushRegistrationError.ownedByAnotherAccount
    }
    if !Task.isCancelled, current() { device.permitDelivery(token, generation: generation) }
  }

  private func cleanInstallation(_ bundle: String, generation: UUID) async -> (PushInstallation, Set<String>)? {
    do {
      return try await PushRetry.run(while: { backend.sessionGeneration == generation }) {
        do {
          let installation = try PushInstallation(bundleID: bundle)
          let verified = try await backend.finishPushRevocation(installation: installation, generation: generation, suspend: device.suspendEnrollment)
          try Task.checkCancellation()
          return (installation, verified)
        } catch {
          if !Task.isCancelled, backend.sessionGeneration == generation { device.suspendEnrollment() }
          throw error
        }
      }
    } catch { return nil }
  }
}
