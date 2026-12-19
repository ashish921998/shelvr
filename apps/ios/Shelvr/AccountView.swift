import ShelvrKit
import SwiftUI

private enum InviteSheet: Identifiable {
  case share, redeem
  var id: Self { self }
}

struct AccountView: View {
  nonisolated struct CurrentUser: Decodable {
    let _id: String
    let email: String?
  }
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @State private var user: CurrentUser?
  @State private var firstName: String?
  @State private var userLoaded = false
  @State private var billing: BillingDestination?
  @State private var plan: ServerPlan?
  @State private var planFailed = false
  @State private var planConfirmed = false
  @State private var retry = 0
  @State private var invite: InviteState?
  @State private var inviteSheet: InviteSheet?
  @State private var redeemClock = Date.now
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
      if let invite {
        Section {
          Button { inviteSheet = .share } label: { SettingsRowLabel(title: copy("friendInvite.row"), systemImage: "gift") }
          if invite.canRedeem(at: redeemClock) {
            Button { inviteSheet = .redeem } label: { SettingsRowLabel(title: copy("friendInvite.redeemRow"), systemImage: "ticket") }
          }
        }
      }
      Section {
        Picker(copy("profile.appearance"), selection: $appearance) {
          ForEach(["system", "light", "warmDark"], id: \.self) { mode in
            Text(copy("appearance.\(mode)")).tag(mode)
          }
        }
        .onAppear { if appearance == "neutralDark" { appearance = "warmDark" } }
        if user != nil {
          NavigationLink { SupportChatView() } label: { Text(copy("support.title")) }
        } else if userLoaded {
          Link(destination: SupportConversation.contactURL) { SettingsRowLabel(title: copy("support.contact"), external: true) }
        } else {
          Text(copy("support.title")).redacted(reason: .placeholder).accessibilityHidden(true)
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
    .sheet(item: $inviteSheet) { sheet in
      switch sheet {
      case .share: if let invite { FriendInviteSheet(state: invite, audience: InviteAudience(plan: backend.userID.flatMap { FirstPlan.kept(for: $0) })).paletteSheet() }
      case .redeem: RedeemInviteSheet().paletteSheet()
      }
    }
    .onChange(of: invite == nil) { if invite == nil, inviteSheet == .share { inviteSheet = nil } }
    .task(id: invite?.redeemUntil) {
      while true {
        let now = Date.now
        redeemClock = now
        guard let wait = invite?.secondsUntilRedeemCloses(at: now) else { return }
        do { try await Task.sleep(for: .seconds(wait)) } catch { return }
      }
    }
    .task {
      do {
        for try await state in backend.query("invites:getInvite", as: InviteState?.self) { invite = state }
      } catch {}
    }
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
        for try await fetched in backend.fetchedQuery("subscriptions:getEntitlement", as: ServerPlan.self) {
          plan = fetched.value
          planConfirmed = !fetched.cached
        }
      } catch { if !Task.isCancelled { planFailed = true; plan = nil } }
    }
  }
}

private extension ServerPlan {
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
