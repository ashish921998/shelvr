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
            ShareLink(item: copy("friendInvite.shareMessage", ["code": code, "link": InviteLink.url(code: code)?.absoluteString ?? ""])) {
              Text(copy("friendInvite.share"))
            }.buttonStyle(ShelvrPrimaryStyle())
          } else if failed {
            Text(copy("friendInvite.loadFailed")).foregroundStyle(palette.danger)
            Button(copy("common.retry")) { Task { await load() } }.buttonStyle(ShelvrPrimaryStyle(compact: true))
          } else {
            ProgressView().frame(maxWidth: .infinity)
          }
          if state.earnedMonths > 0 { stat("friendInvite.earned", state.earnedMonths) }
          if state.pendingFriends > 0 { stat("friendInvite.waiting", state.pendingFriends) }
        }
        .padding(ShelvrStyle.Space.screen)
      }
      .background(palette.background.ignoresSafeArea())
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button(copy("common.done")) { dismiss() } } }
      .navigationBarTitleDisplayMode(.inline)
    }
    .task { code = state.code; if code == nil { await load() } }
  }

  private func stat(_ key: String, _ value: Int) -> some View {
    HStack { Text(copy(key)); Spacer(); Text(value.formatted()).monospacedDigit().bold() }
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
  @State private var message: String?
  @State private var applied = false
  @State private var sending = false

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: ShelvrStyle.Space.inset) {
          Text(copy("friendInvite.redeemTitle")).font(.title2.bold())
          Text(copy("friendInvite.redeemBody")).foregroundStyle(palette.muted)
          TextField(copy("friendInvite.redeemPlaceholder"), text: $code)
            .textInputAutocapitalization(.characters)
            .autocorrectionDisabled()
            .textFieldStyle(.roundedBorder)
            .disabled(applied)
            .accessibilityIdentifier("invite-code-field")
          if let message {
            Text(message).foregroundStyle(applied ? palette.foreground : palette.danger)
              .accessibilityIdentifier("invite-redeem-message")
          }
          Button(copy(applied ? "common.done" : "friendInvite.redeemSubmit")) {
            if applied { dismiss() } else { Task { await submit() } }
          }
          .buttonStyle(ShelvrPrimaryStyle())
          .disabled(sending || (!applied && code.trimmingCharacters(in: .whitespaces).isEmpty))
        }
        .padding(ShelvrStyle.Space.screen)
      }
      .scrollDismissesKeyboard(.interactively)
      .background(palette.background.ignoresSafeArea())
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button(copy("common.cancel")) { dismiss() } } }
      .navigationBarTitleDisplayMode(.inline)
    }
  }

  private func submit() async {
    sending = true
    defer { sending = false }
    do {
      let result: InviteRedeemResult = try await backend.client.mutation(
        "invites:redeemInviteCode", with: ["code": code.trimmingCharacters(in: .whitespacesAndNewlines)])
      message = copy(result.status.copyKey)
      applied = result.status == .applied
    } catch { message = copy("friendInvite.redeemFailed") }
  }
}
