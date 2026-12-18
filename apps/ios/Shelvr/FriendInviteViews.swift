import ShelvrKit
import SwiftUI

struct FriendInviteSheet: View {
  let state: InviteState
  let audience: InviteAudience
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.dismiss) private var dismiss
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var createFailed = false
  @State private var copied = false

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(spacing: ShelvrStyle.Space.focus) {
          header
          slotsCard
          codeRow
          Text(copy("friendInvite.alreadyPro"))
            .font(.footnote).foregroundStyle(palette.muted).multilineTextAlignment(.center)
            .padding(.horizontal, ShelvrStyle.Space.related)
        }
        .foregroundStyle(palette.foreground)
        .padding(.horizontal, ShelvrStyle.Space.screen)
        .padding(.bottom, ShelvrStyle.Space.inset)
      }
      .toolbar {
        ToolbarItem(placement: .topBarTrailing) {
          Button(copy("common.close"), systemImage: "xmark") { dismiss() }
        }
      }
      .toolbarTitleDisplayMode(.inline)
      .safeAreaInset(edge: .bottom) {
        if let code = state.code {
          ShareLink(item: copy(audience.copyKeys.shareMessage, ["code": code, "link": InviteLink.url(code: code).absoluteString])) {
            Label(copy(audience.copyKeys.share), systemImage: "square.and.arrow.up")
          }
          .buttonStyle(ShelvrPrimaryStyle())
          .padding(.horizontal, ShelvrStyle.Space.screen)
          .padding(.vertical, ShelvrStyle.Space.tight)
        }
      }
      .task { if state.code == nil { await create() } }
    }
  }

  private var header: some View {
    VStack(spacing: ShelvrStyle.Space.row) {
      if !typeSize.isAccessibilitySize {
        HStack(spacing: ShelvrStyle.Space.focus) {
          ClayArtwork(icon: .save, side: 92)
          Circle()
            .strokeBorder(palette.border, style: StrokeStyle(lineWidth: 2, dash: [6, 5]))
            .background(Circle().fill(palette.surface))
            .frame(width: 84, height: 84)
            .overlay { Image(systemName: "questionmark").font(.largeTitle.weight(.bold)).foregroundStyle(palette.muted) }
            .accessibilityHidden(true)
        }
        .padding(.top, ShelvrStyle.Space.related)
      }
      Text(copy(audience.copyKeys.title)).displayFont(.title).multilineTextAlignment(.center)
        .accessibilityAddTraits(.isHeader)
      Text(copy(audience.copyKeys.body)).font(.subheadline).foregroundStyle(palette.muted).multilineTextAlignment(.center)
    }
    .frame(maxWidth: .infinity)
  }

  @ViewBuilder private var slotsCard: some View {
    let now = Date.now
    let expiries = state.claimsCountUntil.map { Date(timeIntervalSince1970: $0 / 1000) }.filter { $0 > now }.sorted()
    if expiries.isEmpty {
      slotsCard(at: now)
    } else {
      TimelineView(.explicit([now] + expiries)) { slotsCard(at: $0.date) }
    }
  }

  private func slotsCard(at date: Date) -> some View {
    let shape = RoundedRectangle(cornerRadius: ShelvrStyle.Radius.card, style: .continuous)
    return VStack(alignment: .leading, spacing: ShelvrStyle.Space.inset) {
      VStack(alignment: .leading, spacing: ShelvrStyle.Space.tight) {
        Text(copy("friendInvite.slotsSummary", ["claimed": "\(state.claimed(at: date))", "cap": "\(state.yearlyCap)"]))
          .font(.title3.bold())
        Text(copy("friendInvite.limit")).font(.subheadline).foregroundStyle(palette.muted)
      }
      HStack(alignment: .top, spacing: ShelvrStyle.Space.related) {
        ForEach(Array(state.slots(at: date).enumerated()), id: \.offset) { _, slot in
          InviteSlotView(slot: slot)
        }
      }
      if state.pendingFriends > 0, state.claimed(at: date) < state.yearlyCap {
        Text(copy("friendInvite.waitingCount", count: state.pendingFriends)).font(.subheadline).foregroundStyle(palette.primaryText)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(ShelvrStyle.Space.screen)
    .background(palette.honey.opacity(0.12), in: shape)
    .overlay { shape.strokeBorder(palette.honey.opacity(0.28), lineWidth: 1) }
  }

  private var codeRow: some View {
    let shape = RoundedRectangle(cornerRadius: ShelvrStyle.Radius.action, style: .continuous)
    return Group {
      if let code = state.code {
        HStack(spacing: ShelvrStyle.Space.row) {
          VStack(alignment: .leading, spacing: ShelvrStyle.Space.tight) {
            Text(copy("friendInvite.codeLabel")).font(.caption.weight(.semibold)).foregroundStyle(palette.muted)
            Text(code).font(.title.monospaced().bold()).tracking(1.5).minimumScaleFactor(0.6).lineLimit(1)
              .textSelection(.enabled).accessibilityIdentifier("invite-code")
          }
          Spacer(minLength: ShelvrStyle.Space.related)
          Button {
            UIPasteboard.general.string = code
            copied = true
          } label: {
            Label(copy(copied ? "friendInvite.copied" : "friendInvite.copyCode"), systemImage: copied ? "checkmark" : "doc.on.doc")
              .font(.subheadline.weight(.semibold))
              .contentTransition(.symbolEffect(.replace))
              .padding(.horizontal, ShelvrStyle.Space.inset)
              .frame(minHeight: ShelvrStyle.hitTarget)
              .background(palette.border.opacity(0.6), in: .capsule)
          }
          .buttonStyle(.plain)
          .sensoryFeedback(.success, trigger: copied) { _, now in now }
          .task(id: copied) {
            guard copied else { return }
            try? await Task.sleep(for: .seconds(2))
            copied = false
          }
        }
      } else if createFailed {
        VStack(alignment: .leading, spacing: ShelvrStyle.Space.related) {
          Text(copy("friendInvite.loadFailed")).foregroundStyle(palette.danger)
          Button(copy("common.retry")) { Task { await create() } }
        }
      } else {
        ProgressView().frame(maxWidth: .infinity, minHeight: ShelvrStyle.hitTarget)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(ShelvrStyle.Space.inset)
    .background(palette.surface, in: shape)
    .overlay { shape.strokeBorder(palette.border, lineWidth: 1) }
  }

  private func create() async {
    createFailed = false
    do { let _: InviteCreateResult = try await backend.client.mutation("invites:createInviteCode") }
    catch { if !Task.isCancelled { createFailed = true } }
  }
}

extension View {
  func inviteOffer(_ invite: InviteState?, audience: InviteAudience, isDue: Bool, offer: Binding<InviteOfferState>) -> some View {
    modifier(InviteOffer(invite: invite, audience: audience, isDue: isDue, offer: offer))
  }
}

private struct InviteOffer: ViewModifier {
  let invite: InviteState?
  let audience: InviteAudience
  let isDue: Bool
  @Binding var offer: InviteOfferState
  @State private var showing = false

  func body(content: Content) -> some View {
    content
      .sheet(isPresented: $showing) {
        if let invite { FriendInviteSheet(state: invite, audience: audience).paletteSheet() }
      }
      .onChange(of: isDue && invite != nil, initial: true) {
        if offer.present(isDue: isDue, loaded: invite != nil) { showing = true }
      }
      .onChange(of: invite == nil) { if invite == nil { showing = false } }
  }
}

private struct InviteSlotView: View {
  let slot: InviteSlot
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: ShelvrStyle.Radius.tile, style: .continuous)
    VStack(spacing: ShelvrStyle.Space.related) {
      Image(systemName: symbol).font(.title2.weight(.semibold)).foregroundStyle(ink)
      Text(copy("friendInvite.slotMonth")).font(.caption.weight(.bold)).textCase(.uppercase).tracking(0.6)
        .multilineTextAlignment(.center).foregroundStyle(ink)
    }
    .frame(maxWidth: .infinity, minHeight: 84)
    .padding(.horizontal, ShelvrStyle.Space.tight)
    .background(fill, in: shape)
    .overlay {
      if slot == .open { shape.strokeBorder(palette.muted.opacity(0.45), style: StrokeStyle(lineWidth: 1.5, dash: [6, 5])) }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(copy(label))
  }

  private var fill: Color {
    switch slot {
    case .claimed: palette.honey
    case .waiting: palette.surface
    case .open: .clear
    }
  }

  private var ink: Color {
    switch slot {
    case .claimed: palette.onHoney
    case .waiting: palette.primaryText
    case .open: palette.muted
    }
  }

  private var symbol: String {
    switch slot {
    case .claimed: "checkmark.seal.fill"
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
