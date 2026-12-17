import ShelvrKit
import SwiftUI

struct FriendInviteSheet: View {
  let state: InviteState
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.dismiss) private var dismiss
  @State private var code: String?
  @State private var failed = false

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: ShelvrStyle.Space.inset) {
          Text(copy("friendInvite.title")).font(.title2.bold())
          Text(copy("friendInvite.body"))
          Text(copy("friendInvite.limit")).foregroundStyle(palette.muted)
          Text(copy("friendInvite.alreadyPro")).font(.footnote).foregroundStyle(palette.muted)
          if let code {
            VStack(alignment: .leading, spacing: ShelvrStyle.Space.tight) {
              Text(copy("friendInvite.codeLabel")).font(.footnote.weight(.semibold)).foregroundStyle(palette.muted)
              Text(code).font(.title.monospaced().bold()).textSelection(.enabled)
                .accessibilityIdentifier("invite-code")
            }
            ShareLink(item: copy("friendInvite.shareMessage", ["code": code, "link": InviteLink.url(code: code).absoluteString])) {
              Text(copy("friendInvite.share"))
            }.buttonStyle(ShelvrPrimaryStyle())
          } else if failed {
            Text(copy("friendInvite.loadFailed")).foregroundStyle(palette.danger)
            Button(copy("common.retry")) { Task { await load() } }.buttonStyle(ShelvrPrimaryStyle(compact: true))
          } else {
            ProgressView().frame(maxWidth: .infinity)
          }
          if state.earnedMonths > 0 { Text(copy("friendInvite.earnedCount", count: state.earnedMonths)) }
          if state.pendingFriends > 0 { Text(copy("friendInvite.waitingCount", count: state.pendingFriends)) }
        }
        .padding(ShelvrStyle.Space.screen)
      }
      .background(palette.background.ignoresSafeArea())
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button(copy("common.done")) { dismiss() } } }
      .navigationBarTitleDisplayMode(.inline)
    }
    .task { code = state.code; if code == nil { await load() } }
  }

  private func load() async {
    failed = false
    do {
      let created: InviteCode = try await backend.client.mutation("invites:createInviteCode")
      code = created.code
    } catch { if !Task.isCancelled { failed = true } }
  }
}

struct RedeemInviteSheet: View {
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.dismiss) private var dismiss
  @State private var code = ""
  @State private var attempt = RedeemAttempt.idle

  var body: some View {
    NavigationStack {
      PaletteForm {
        Section {
          TextField(copy("friendInvite.redeemPlaceholder"), text: $code)
            .textInputAutocapitalization(.characters)
            .autocorrectionDisabled()
            .disabled(attempt == .applied)
            .onSubmit(submit)
            .accessibilityIdentifier("invite-code-field")
        } footer: {
          Text(copy("friendInvite.redeemBody"))
        }
        if let key = attempt.copyKey {
          Text(copy(key)).foregroundStyle(attempt == .applied ? palette.foreground : palette.danger)
            .accessibilityIdentifier("invite-redeem-message")
        }
      }
      .sheetTitle(copy("friendInvite.redeemTitle"))
      .scrollDismissesKeyboard(.interactively)
      .interactiveDismissDisabled(attempt == .sending)
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button(copy("common.cancel")) { dismiss() } } }
      .safeAreaInset(edge: .bottom) {
        Button(copy(attempt == .applied ? "common.done" : "friendInvite.redeemSubmit")) {
          if attempt == .applied { dismiss() } else { submit() }
        }
        .buttonStyle(ShelvrPrimaryStyle())
        .disabled(attempt == .sending || (attempt != .applied && code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty))
        .padding(.horizontal, ShelvrStyle.Space.screen)
        .padding(.vertical, ShelvrStyle.Space.tight)
      }
    }
  }

  private func submit() {
    guard attempt != .sending, attempt != .applied, !code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
    attempt = .sending
    Task {
      do {
        let result: InviteRedeemResult = try await backend.client.mutation("invites:redeemInviteCode", with: ["code": code])
        attempt = .settled(result.status)
      } catch { attempt = .networkFailure }
    }
  }
}
