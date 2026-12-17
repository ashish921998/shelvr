import ShelvrKit
import SwiftUI

struct FriendInviteSheet: View {
  let state: InviteState
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.dismiss) private var dismiss
  @State private var createFailed = false
  @State private var copied = false

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: ShelvrStyle.Space.inset) {
          Text(copy("friendInvite.body"))
          slotsCard
          codeRow
          VStack(alignment: .leading, spacing: ShelvrStyle.Space.tight) {
            Text(copy("friendInvite.limit"))
            Text(copy("friendInvite.alreadyPro"))
          }
          .font(.footnote).foregroundStyle(palette.muted)
        }
        .foregroundStyle(palette.foreground)
        .padding(.horizontal, ShelvrStyle.Space.screen)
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

  private var slotsCard: some View {
    VStack(alignment: .leading, spacing: ShelvrStyle.Space.row) {
      Text(copy("friendInvite.slotsSummary", ["claimed": "\(min(state.claimedThisYear, state.yearlyCap))", "cap": "\(state.yearlyCap)"]))
        .font(.headline)
      HStack(alignment: .top, spacing: ShelvrStyle.Space.related) {
        ForEach(Array(state.slots.enumerated()), id: \.offset) { _, slot in
          InviteSlotView(slot: slot)
        }
      }
      if state.pendingFriends > 0 {
        Text(copy("friendInvite.waitingCount", count: state.pendingFriends)).font(.subheadline).foregroundStyle(palette.muted)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(ShelvrStyle.Space.inset)
    .background(palette.surface, in: .rect(cornerRadius: ShelvrStyle.Radius.tile))
  }

  private var codeRow: some View {
    VStack(alignment: .leading, spacing: ShelvrStyle.Space.related) {
      Text(copy("friendInvite.codeLabel")).font(.subheadline).foregroundStyle(palette.muted)
      if let code = state.code {
        HStack(spacing: ShelvrStyle.Space.row) {
          Text(code).font(.largeTitle.monospaced().bold()).minimumScaleFactor(0.6)
            .textSelection(.enabled).accessibilityIdentifier("invite-code")
          Spacer(minLength: ShelvrStyle.Space.related)
          Button {
            UIPasteboard.general.string = code
            copied = true
          } label: {
            Text(copy(copied ? "friendInvite.copied" : "friendInvite.copyCode")).font(.subheadline.weight(.semibold))
              .foregroundStyle(palette.primaryText)
              .frame(minWidth: ShelvrStyle.hitTarget, minHeight: ShelvrStyle.hitTarget)
          }
          .task(id: copied) {
            guard copied else { return }
            try? await Task.sleep(for: .seconds(2))
            copied = false
          }
        }
      } else if createFailed {
        Text(copy("friendInvite.loadFailed")).foregroundStyle(palette.danger)
        Button(copy("common.retry")) { Task { await create() } }
      } else {
        ProgressView().frame(maxWidth: .infinity)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(ShelvrStyle.Space.inset)
    .background(palette.surface, in: .rect(cornerRadius: ShelvrStyle.Radius.tile))
  }

  private func create() async {
    createFailed = false
    do { let _: InviteCreateResult = try await backend.client.mutation("invites:createInviteCode") }
    catch { if !Task.isCancelled { createFailed = true } }
  }
}

private struct InviteSlotView: View {
  let slot: InviteSlot
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: ShelvrStyle.Radius.tile, style: .continuous)
    VStack(spacing: ShelvrStyle.Space.tight) {
      Image(systemName: symbol).font(.title2).foregroundStyle(slot == .claimed ? palette.primaryText : palette.muted)
      Text(copy("friendInvite.slotMonth")).font(.caption.weight(.semibold)).multilineTextAlignment(.center)
        .foregroundStyle(slot == .claimed ? palette.foreground : palette.muted)
    }
    .frame(maxWidth: .infinity, minHeight: 76)
    .padding(.horizontal, ShelvrStyle.Space.tight)
    .background(slot == .claimed ? palette.primaryText.opacity(0.10) : .clear, in: shape)
    .overlay {
      if slot == .open { shape.strokeBorder(palette.border, style: StrokeStyle(lineWidth: 1.5, dash: [6, 5])) }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(copy(label))
  }

  private var symbol: String {
    switch slot {
    case .claimed: "gift.fill"
    case .waiting: "hourglass"
    case .open: "gift"
    }
  }

  private var label: String {
    switch slot {
    case .claimed: "friendInvite.slotClaimed"
    case .waiting: "friendInvite.slotWaiting"
    case .open: "friendInvite.slotOpen"
    }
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
