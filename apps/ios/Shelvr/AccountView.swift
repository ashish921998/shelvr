import ShelvrKit
import SwiftUI

struct AccountView: View {
  nonisolated struct CurrentUser: Decodable {
    let _id: String
    let email: String?
  }
  private nonisolated struct Plan: Decodable {
    let status: String
    let expiresAt: Double?
    func active(at date: Date) -> Bool {
      status == "lifetime" || (["pro", "trialing"].contains(status) && (expiresAt ?? 0) > date.timeIntervalSince1970 * 1000)
    }
    func title(at date: Date, copy: Copy) -> String {
      if active(at: date) {
        switch status {
        case "trialing": return copy("pro.trial")
        case "lifetime": return copy("pro.lifetime")
        default: return "Pro"
        }
      }
      return copy(status == "none" ? "pro.viewPlans" : "pro.lapsed")
    }
  }
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @State private var user: CurrentUser?
  @State private var firstName: String?
  @State private var userLoaded = false
  @State private var billing: BillingDestination?
  @State private var plan: Plan?
  @State private var planFailed = false
  @State private var planConfirmed = false
  @State private var retry = 0
  @State private var signingOut = false
  @State private var signOutFailed = false
  @AppStorage("swift.appearance") private var appearance = "system"
  @Environment(\.palette) private var palette

  var body: some View {
    PaletteList {
      Section {
        Label {
          VStack(alignment: .leading, spacing: 2) {
            Text(firstName ?? user?.email ?? copy("account.signedIn"))
            if firstName != nil, let email = user?.email {
              Text(email).font(.footnote).foregroundStyle(palette.muted)
            }
          }
        } icon: { Image(systemName: "person.crop.circle") }
          .accessibilityIdentifier("signed-in-user")
        if let plan {
          TimelineView(.periodic(from: .now, by: 60)) { context in
            Button { billing = plan.active(at: .now) ? .manage : .paywall } label: {
              SettingsRowLabel(title: plan.title(at: context.date, copy: copy), systemImage: "sparkles")
            }.disabled(!planConfirmed)
          }
        } else if planFailed { Button(copy("common.retry")) { retry += 1 } }
        else { Label { Text(copy("pro.checking")) } icon: { ProgressView() } }
      }
      Section {
        Picker(copy("profile.appearance"), selection: $appearance) {
          ForEach(["system", "light", "warmDark"], id: \.self) { mode in
            Text(copy("appearance.\(mode)")).tag(mode)
          }
        }
        .onAppear { if appearance == "neutralDark" { appearance = "warmDark" } }
        if user != nil {
          NavigationLink(copy("feedback.open")) { FeedbackView().scrollContentBackground(.hidden).background(palette.background.ignoresSafeArea()) }
        } else if userLoaded {
          Link(destination: FeedbackView.support) { SettingsRowLabel(title: copy("support.contact"), external: true) }
        } else {
          Text(copy("feedback.open")).redacted(reason: .placeholder).accessibilityHidden(true)
        }
        NavigationLink(copy("profile.settings")) { AccountSettingsView().scrollContentBackground(.hidden).background(palette.background.ignoresSafeArea()) }
      }
      Section {
        Button {
          guard !signingOut else { return }
          signingOut = true
          Task {
            defer { signingOut = false }
            do { try await backend.signOut() } catch { Analytics.failure("sign_out_failed"); signOutFailed = true }
          }
        } label: {
          Text(copy(signingOut ? "account.signingOut" : "account.signOut")).frame(maxWidth: .infinity)
        }.disabled(signingOut)
        if signOutFailed { Text(copy("account.signOutFailed")).foregroundStyle(palette.danger) }
      }
    }
    .scrollContentBackground(.hidden)
    .background(palette.background.ignoresSafeArea())
    .sheet(item: $billing) { BillingSheet(destination: $0, placement: plan.map { !$0.active(at: .now) && $0.status != "none" } == true ? "profile_lapsed" : "profile") }
    .task {
      do {
        for try await user in backend.query("users:getCurrentUser", as: CurrentUser?.self) { self.user = user; userLoaded = true }
      } catch { if !Task.isCancelled { userLoaded = true } }
    }
    .task {
      do {
        for try await name in backend.query("users:getMyFirstName", as: String?.self) { firstName = name }
      } catch {}
    }
    .task(id: retry) {
      planFailed = false
      planConfirmed = false
      do {
        for try await fetched in backend.fetchedQuery("subscriptions:getEntitlement", as: Plan.self) {
          plan = fetched.value
          planConfirmed = !fetched.cached
        }
      } catch { if !Task.isCancelled { planFailed = true; plan = nil } }
    }
  }

}

private struct FeedbackView: View {
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @State private var message = ""
  @State private var sending = false
  @State private var sent = false
  @State private var failed = false

  var body: some View {
    PaletteForm {
      if sent { Text(copy("feedback.thanks")) }
      else {
        Section {
          TextField(copy("feedback.placeholder"), text: $message, axis: .vertical)
            .lineLimit(4...10)
            .disabled(sending)
            .accessibilityLabel(copy("feedback.messageLabel"))
        } header: { Text(copy("feedback.prompt")) } footer: { Text(copy("feedback.replyNotice")) }
        Button(copy(sending ? "feedback.sending" : "feedback.send"), action: submit)
          .disabled(sending || message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || message.utf16.count > 1000)
        Text("\(message.utf16.count) / 1000").font(.caption).foregroundStyle(.secondary)
        if failed {
          Text(copy("feedback.sendFailedContact"))
          Link(destination: Self.support) { SettingsRowLabel(title: copy("support.contact"), external: true) }
        }
      }
    }.navigationTitle(copy("feedback.open"))
      .onAppear { Analytics.capture("feedback_opened", ["surface": "profile"]) }
  }

  static let support = URL(string: "mailto:ashish921998@zohomail.in?subject=Shelvr%20Support")!

  private func submit() {
    guard !sending, let owner = backend.userID else { return }
    let session = backend.sessionGeneration
    sending = true; failed = false
    let content = message.trimmingCharacters(in: .whitespacesAndNewlines)
    Task {
      defer { sending = false }
      guard backend.userID == owner, backend.sessionGeneration == session else { return }
      do {
        nonisolated struct Receipt: Decodable { let deliveryState: String }
        let receipt: Receipt = try await backend.client.mutation("feedback:submitFeedback", with: [
          "message": content, "platform": "ios", "surface": "profile",
          "buildVariant": backend.environment.variant.rawValue,
          "appVersion": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String])
        guard !Task.isCancelled, backend.userID == owner, backend.sessionGeneration == session else { return }
        Analytics.capture("feedback_submitted", ["surface": "profile", "char_count": content.utf16.count, "delivery": receipt.deliveryState])
        sent = true; message = ""
      } catch {
        guard !Task.isCancelled, backend.userID == owner, backend.sessionGeneration == session else { return }
        Analytics.failure("feedback_submit_failed")
        failed = true
      }
    }
  }
}
