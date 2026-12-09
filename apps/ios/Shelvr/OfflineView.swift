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
      if signOutFailed { Text(copy("account.signOutFailed")).foregroundStyle(.red) }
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
