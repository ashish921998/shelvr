import GoogleSignIn
import ShelvrKit
import SwiftUI

struct RootView: View {
  @Environment(PushDevice.self) private var pushDevice
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @AppStorage("swift.appearance") private var appearance = "system"
  @State private var namePrompts = MemberNamePrompts()
  @State private var invites = InviteEntry()
  @State private var pendingLink: AppLink?
  @State private var launching = true
  @State private var revealingSignIn = false

  var body: some View {
    VStack(spacing: 0) {
      OfflineBanner()
      Group {
        switch backend.status {
        case .starting: StartingView()
        case .signedOut, .signedIn: InviteEntryView(entry: invites, pendingLink: $pendingLink)
        case .offline: OfflineView()
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
    .environment(invites)
    .environment(\.waitingForLaunch, launching && !revealingSignIn)
    .environment(namePrompts)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(palette.background)
    .accessibilityHidden(launching)
    .overlayPreferenceValue(SignInLaunchTarget.self) { target in
      if launching {
        GeometryReader { screen in
          let wordmark = target.wordmark.map { screen[$0] }
          AlpineLaunchView(
            signInHeight: target.landscape.map { screen[$0].height } ?? 0,
            wordmark: wordmark,
            revealSignIn: { revealingSignIn = true }
          ) { withAnimation { launching = false } }
          .mask(alignment: .top) {
            Rectangle().frame(height: revealingSignIn ? wordmark?.maxY : nil)
          }
        }
        .ignoresSafeArea()
        .compositingGroup()
        .allowsHitTesting(!revealingSignIn)
      }
    }
    .preferredColorScheme(appearance == "system" ? nil : appearance == "light" ? .light : .dark)
    .foregroundStyle(palette.foreground)
    .fontDesign(.rounded)
    .onChange(of: SiriNavigation.shared.pendingLibrary, initial: true) { _, request in
      if let request, let link = SiriNavigation.shared.consume(request) { route(link) }
    }
    .onChange(of: pushDevice.link, initial: true) { _, link in
      if let link { route(link); pushDevice.link = nil }
    }
    .onChange(of: backend.sessionGeneration) { _, session in
      if let queued = invites.discardNavigation(unless: session) { route(queued) }
    }
    .task(id: backend.sessionGeneration) {
      if backend.status == .signedOut { Analytics.identify(nil); PaywallFunnel.shared.reset() }
      if backend.status == .offline {
        let id = await backend.offlineAccountID()
        guard !Task.isCancelled, backend.status == .offline else { return }
        Analytics.restoredOffline(accountID: id)
      }
      guard backend.status == .signedIn else { return }
      do {
        for try await user in backend.query("users:getCurrentUser", as: AccountView.CurrentUser?.self) {
          try Task.checkCancellation()
          if let user {
            guard backend.userID == user._id else { return }
            Analytics.identify(user._id, authenticated: true)
          } else if backend.userID == nil { Analytics.identify(nil) }
        }
      } catch { if !Task.isCancelled { Analytics.failure("analytics_identity_failed") } }
    }
    .modifier(SharedInboxReceiver(reveal: route))
    .modifier(SiriSetup())
    .onOpenURL { url in
      if GIDSignIn.sharedInstance.handle(url) { return }
      if let link = AppLink(url.absoluteString), link.path != ["sign-in"] { route(link) }
    }
    .onChange(of: backend.status, initial: true) { _, status in
      if status == .signedOut { LocalTrialNotifications.shared.replace([], copy: copy) }
    }
    .animation(.default, value: backend.status)
  }
  private func route(_ link: AppLink) {
    withAnimation { launching = false }
    if !invites.route(link) { pendingLink = SaveSpotReveal.merge(link, into: pendingLink) }
  }

}
