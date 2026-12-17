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
  @State private var height: CGFloat = 300
  @FocusState private var focused: Bool

  var body: some View {
    ScrollView {
      form
        .foregroundStyle(palette.foreground).padding(ShelvrStyle.Space.focus).padding(.top, ShelvrStyle.Space.related)
        .fixedSize(horizontal: false, vertical: true)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
    }
    .scrollBounceBehavior(.basedOnSize)
    .presentationDetents([.height(height)]).presentationDragIndicator(.visible)
    .interactiveDismissDisabled(attempt == .sending)
    .onAppear { focused = true }
  }

  private var form: some View {
    VStack(alignment: .leading, spacing: 14) {
      HStack(alignment: .firstTextBaseline) {
        Text(copy("friendInvite.redeemTitle")).font(.title2.bold()).accessibilityAddTraits(.isHeader)
        Spacer()
        Button(copy("common.cancel")) { dismiss() }
          .foregroundStyle(palette.muted)
          .disabled(attempt == .sending)
      }
      TextField(copy("friendInvite.redeemPlaceholder"), text: $code)
        .font(.title3.weight(.semibold).monospaced())
        .textInputAutocapitalization(.characters)
        .autocorrectionDisabled()
        .submitLabel(.go)
        .focused($focused)
        .disabled(attempt == .sending || attempt == .applied)
        .onSubmit(submit)
        .padding(.horizontal, ShelvrStyle.Space.inset).frame(minHeight: ShelvrStyle.compactPrimaryHeight)
        .background(palette.surface, in: .rect(cornerRadius: ShelvrStyle.Radius.tile))
        .accessibilityIdentifier("invite-code-field")
      if let key = attempt.copyKey {
        Text(copy(key)).font(.subheadline).foregroundStyle(attempt == .applied ? palette.foreground : palette.danger)
          .accessibilityIdentifier("invite-redeem-message")
      } else {
        Text(copy("friendInvite.redeemBody")).font(.subheadline).foregroundStyle(palette.muted)
      }
      Button(copy(attempt == .applied ? "common.done" : "friendInvite.redeemSubmit")) {
        if attempt == .applied { dismiss() } else { submit() }
      }
      .buttonStyle(ShelvrPrimaryStyle())
      .disabled(attempt == .sending || (attempt != .applied && code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty))
      .padding(.top, ShelvrStyle.Space.tight)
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
