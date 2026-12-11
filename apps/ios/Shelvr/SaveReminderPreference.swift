import ShelvrKit
import SwiftUI
import UserNotifications

struct SaveReminderPreference: View {
  @EnvironmentObject private var pushDevice: PushDevice
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.scenePhase) private var phase
  @State private var permitted = false
  @State private var preferences: TrialNotificationPreferences?
  @State private var busy = false
  @State private var message = ""
  @State private var attempt = 0
  @State private var readFailed = false

  var body: some View {
    VStack(alignment: .leading) {
      if let preferences {
        Toggle(copy("notifications.remindersToggle"), isOn: Binding(get: { permitted && preferences.remindersEnabled }, set: { value in
          Task { await set(value) }
        })).disabled(busy)
      }
      if readFailed {
        Text(copy("errors.retrySoon")).font(.footnote).foregroundStyle(.secondary)
        Button(copy("common.retry")) { attempt += 1 }
      }
      if !message.isEmpty { Text(message).font(.footnote).foregroundStyle(.secondary) }
    }
    .task(id: phase) {
      guard phase == .active else { return }
      let status = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
      guard !Task.isCancelled else { return }
      permitted = [.authorized, .provisional, .ephemeral].contains(status)
    }
    .task(id: attempt) {
      readFailed = false
      do {
        for try await value in backend.query("notifications:getPreferences", as: TrialNotificationPreferences.self) { preferences = value }
      } catch { if !Task.isCancelled { readFailed = true } }
    }
  }

  // No weekly shelf switch: this app has no weekly shelf screen, and the backend sends the
  // weekly shelf push only to devices that can open it.
  private func set(_ enabled: Bool) async {
    guard !busy else { return }
    let session = backend.sessionGeneration
    busy = true
    defer { busy = false }
    message = ""
    do {
      if enabled {
        let allowed = try await pushDevice.requestAuthorization()
        permitted = allowed
        if allowed { pushDevice.retryEnrollment() }
        guard allowed else { message = copy("notifications.remindersDisabledBody"); return }
      }
      guard backend.status == .signedIn, session == backend.sessionGeneration else { return }
      try await backend.client.mutation("notifications:setSaveReminders", with: ["enabled": enabled, "timezone": TimeZone.current.identifier])
      if !enabled { Analytics.capture("notification_disabled", ["notification_kind": "save_reminders"]) }
      for try await saved in backend.query("notifications:getPreferences", as: TrialNotificationPreferences.self) {
        guard backend.status == .signedIn, session == backend.sessionGeneration else { return }
        preferences = saved
        if saved.remindersEnabled != enabled { message = copy("errors.retrySoon") }
        return
      }
    } catch { message = copy("errors.retrySoon") }
  }
}
