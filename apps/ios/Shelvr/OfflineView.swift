import ShelvrKit
import SwiftUI

struct OfflineView: View {
  let retry: (() -> Void)?
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @State private var signingOut = false
  @State private var signOutFailed = false

  init(retry: (() -> Void)? = nil) {
    self.retry = retry
  }

  var body: some View {
    VStack(spacing: 16) {
      Image(systemName: "wifi.slash")
        .font(.system(size: 40))
        .foregroundStyle(palette.muted)
      Text(copy("errors.connection"))
        .multilineTextAlignment(.center)
      Button(copy("common.tryAgain")) {
        if let retry { retry() } else { Task { await backend.start() } }
      }
      .buttonStyle(.signIn)
      Button(copy(signingOut ? "account.signingOut" : "account.signOut")) {
        guard !signingOut else { return }
        signingOut = true
        signOutFailed = false
        Task {
          defer { signingOut = false }
          do { try await backend.signOut() } catch { Analytics.failure("sign_out_failed"); signOutFailed = true }
        }
      }
      .foregroundStyle(palette.muted)
      .disabled(signingOut)
      .accessibilityIdentifier("offline_sign_out")
      if signOutFailed { Text(copy("account.signOutFailed")).foregroundStyle(palette.danger) }
    }
    .padding(24)
  }
}

struct StartingView: View {
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @State private var slow = false

  var body: some View {
    VStack(spacing: 16) {
      if slow {
        Image(systemName: "wifi.slash")
          .font(.system(size: 40))
          .foregroundStyle(palette.muted)
        Text(copy("errors.connection"))
          .multilineTextAlignment(.center)
      }
      ProgressView()
    }
    .padding(24)
    .task {
      try? await Task.sleep(for: .seconds(8))
      if !Task.isCancelled { slow = true }
    }
  }
}

struct OfflineBanner: View {
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var shown = false

  var body: some View {
    VStack(spacing: 0) {
      if shown {
        Label(copy("errors.offlineBanner"), systemImage: "wifi.slash")
          .font(.footnote.weight(.medium))
          .foregroundStyle(palette.muted)
          .multilineTextAlignment(.center)
          .padding(.horizontal, 16)
          .padding(.vertical, 6)
          .frame(maxWidth: .infinity)
          .background(palette.surface.ignoresSafeArea(edges: .top))
          .overlay(alignment: .bottom) { Rectangle().fill(palette.border).frame(height: 1) }
          .accessibilityElement(children: .combine)
          .accessibilityIdentifier("offline_banner")
          .transition(reduceMotion ? .opacity : .move(edge: .top).combined(with: .opacity))
      }
    }
    .animation(.snappy(duration: 0.3), value: shown)
    .task(id: [backend.isOffline, backend.networkReachable]) {
      guard backend.isOffline else { shown = false; return }
      if backend.networkReachable { try? await Task.sleep(for: .seconds(2)) }
      if !Task.isCancelled, backend.isOffline { shown = true }
    }
    .onChange(of: shown) { _, offline in
      if offline { AccessibilityNotification.Announcement(copy("errors.offlineBanner")).post() }
    }
  }
}
