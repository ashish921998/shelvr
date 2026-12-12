import ShelvrInbox
import ShelvrKit
import SwiftUI
import UserNotifications

struct AccountSettingsView: View {
  @Environment(\.scenePhase) private var phase
  @EnvironmentObject private var pushDevice: PushDevice
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @State private var confirming = false
  @State private var deleting = false
  @State private var failure = false
  @State private var billing: BillingDestination?
  @State private var denied = false
  @State private var restored = false

  var body: some View {
    PaletteList {
      Section {
        SaveReminderPreference()
        if denied, let settings = URL(string: UIApplication.openNotificationSettingsURLString) {
          Link(destination: settings) { SettingsRowLabel(title: copy("permissions.openSettings"), external: true) }
        }
        if pushDevice.blockedSession == backend.sessionGeneration {
          Text(copy("notifications.previousAccount")).foregroundStyle(.secondary)
        }
      }
      Section {
        Button(copy("pro.restore")) { restored = false; billing = .restore }
        if restored { Text(copy("pro.restoredTitle")).foregroundStyle(.secondary) }
        Button { billing = .manage } label: { SettingsRowLabel(title: copy("pro.manage")) }
      }
      Section {
        Link(destination: URL(string: "mailto:ashish921998@zohomail.in?subject=Shelvr%20Support")!) {
          SettingsRowLabel(title: copy("support.contact"), external: true)
        }
        Link(destination: URL(string: "https://tryshelvr.app/terms")!) { SettingsRowLabel(title: copy("legal.terms"), external: true) }
        Link(destination: URL(string: "https://tryshelvr.app/privacy")!) { SettingsRowLabel(title: copy("legal.privacy"), external: true) }
      }
      RefundSharingPreference()
      Section {
        Button(role: .destructive) { confirming = true } label: {
          Text(copy(deleting ? "account.deleting" : "account.delete")).foregroundStyle(palette.danger).frame(maxWidth: .infinity)
        }
        .disabled(deleting)
        if failure { Text(copy("account.deleteFailed")).foregroundStyle(palette.danger) }
      }
    }
    .navigationTitle(copy("profile.settings"))
    .task(id: phase) {
      if phase == .active { denied = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus == .denied }
    }
    .sheet(item: $billing) { destination in
      BillingSheet(destination: destination, confirmed: { if destination == .restore { restored = true } })
    }
    .alert(copy("account.deleteTitle"), isPresented: $confirming) {
      Button(copy("common.cancel"), role: .cancel) {}
      Button(copy("pro.manage")) { billing = .manage }
      Button(copy("account.delete"), role: .destructive, action: deleteAccount)
    } message: {
      Text(["account.deleteIntro", "account.deleteItems", "account.deleteSpaces",
        "account.deleteUploads", "account.subscriptionWarning"].map { copy($0) }.joined(separator: "\n"))
    }
  }

  private func deleteAccount() {
    guard !deleting else { return }
    deleting = true
    failure = false
    Task {
      defer { deleting = false }
      do {
        try await backend.deleteAccount()
        do { try ShareInbox.system()?.discardAll() } catch { Analytics.failure("share_inbox_discard_failed") }
      } catch { Analytics.failure("account_deletion_failed"); failure = true }
    }
  }
}

struct SettingsRowLabel: View {
  let title: String
  var systemImage: String?
  var external = false
  @Environment(\.palette) private var palette

  var body: some View {
    HStack {
      if let systemImage {
        Label { Text(title).foregroundStyle(palette.foreground) } icon: { Image(systemName: systemImage) }
      } else {
        Text(title).foregroundStyle(palette.foreground)
      }
      Spacer(minLength: 8)
      Image(systemName: external ? "arrow.up.right" : "chevron.right")
        .font(.footnote.weight(.semibold))
        .foregroundStyle(Color(.tertiaryLabel))
        .accessibilityHidden(true)
    }
  }
}
