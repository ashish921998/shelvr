import ShelvrKit
import SwiftUI

struct FriendInviteSheet: View {
  let state: InviteState
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.dismiss) private var dismiss
  @State private var createFailed = false

  var body: some View {
    NavigationStack {
      PaletteForm {
        Section {
          Text(copy("friendInvite.body"))
        } footer: {
          VStack(alignment: .leading, spacing: ShelvrStyle.Space.tight) {
            Text(copy("friendInvite.limit"))
            Text(copy("friendInvite.alreadyPro"))
          }
        }
        Section(copy("friendInvite.codeLabel")) {
          if let code = state.code {
            Text(code).font(.title.monospaced().bold()).textSelection(.enabled)
              .accessibilityIdentifier("invite-code")
          } else if createFailed {
            Text(copy("friendInvite.loadFailed")).foregroundStyle(palette.danger)
            Button(copy("common.retry")) { Task { await create() } }
          } else {
            ProgressView().frame(maxWidth: .infinity)
          }
        }
        if state.earnedMonths > 0 || state.pendingFriends > 0 {
          Section {
            if state.earnedMonths > 0 { Text(copy("friendInvite.earnedCount", count: state.earnedMonths)) }
            if state.pendingFriends > 0 { Text(copy("friendInvite.waitingCount", count: state.pendingFriends)) }
          }
        }
      }
      .sheetTitle(copy("friendInvite.title"))
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button(copy("common.done")) { dismiss() } } }
      .safeAreaInset(edge: .bottom) {
        if let code = state.code {
          ShareLink(item: copy("friendInvite.shareMessage", ["code": code, "link": InviteLink.url(code: code).absoluteString])) {
            Text(copy("friendInvite.share"))
          }
          .buttonStyle(ShelvrPrimaryStyle())
          .padding(.horizontal, ShelvrStyle.Space.screen)
          .padding(.vertical, ShelvrStyle.Space.tight)
        }
      }
      .task { if state.code == nil { await create() } }
    }
  }

  private func create() async {
    createFailed = false
    do { let _: InviteCreateResult = try await backend.client.mutation("invites:createInviteCode") }
    catch { if !Task.isCancelled { createFailed = true } }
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
            .disabled(attempt == .sending || attempt == .applied)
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
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button(copy("common.cancel")) { dismiss() }.disabled(attempt == .sending) } }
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
    let submitted = code
    Task {
      do {
        let result: InviteRedeemResult = try await backend.client.mutation("invites:redeemInviteCode", with: ["code": submitted])
        attempt = .settled(result.status)
      } catch { attempt = .networkFailure }
    }
  }
}
