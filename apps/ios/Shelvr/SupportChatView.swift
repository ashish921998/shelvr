import ConvexMobile
import ShelvrKit
import SwiftUI

struct SupportChatView: View {
  @Environment(Backend.self) private var backend
  @Environment(SupportConversation.self) private var chat
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.openURL) private var openURL
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @FocusState private var composing: Bool
  @State private var showAddress = false

  var body: some View {
    ScrollViewReader { proxy in
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 12) {
          VStack(alignment: .leading, spacing: 6) {
            Text(copy("support.intro"))
            Text(copy("support.aiNotice")).font(.footnote).foregroundStyle(palette.muted)
          }
          .padding(14)
          .frame(maxWidth: .infinity, alignment: .leading)
          .background(palette.surface, in: RoundedRectangle(cornerRadius: ShelvrStyle.Radius.card, style: .continuous))
          ForEach(chat.turns) { turn in
            bubble(turn.question, mine: true)
            switch turn.outcome {
            case .waiting: SupportTyping()
            case let .answer(text): bubble(text, mine: false)
            case .contact: bubble(copy("support.unavailable"), mine: false)
            case .failed: Text(copy("support.sendFailed")).font(.footnote).foregroundStyle(palette.danger)
            }
          }
          Color.clear.frame(height: 1).id("bottom")
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
      }
      .scrollDismissesKeyboard(.immediately)
      .simultaneousGesture(TapGesture().onEnded { composing = false })
      .defaultScrollAnchor(.bottom, for: .initialOffset)
      .onChange(of: chat.turns.last) {
        withAnimation(reduceMotion ? nil : .snappy) { proxy.scrollTo("bottom", anchor: .bottom) }
      }
    }
    .safeAreaInset(edge: .bottom) { composer }
    .background(palette.background.ignoresSafeArea())
    .navigationTitle(copy("support.title"))
    .toolbarTitleDisplayMode(.inline)
    .toolbarBackground(palette.background, for: .navigationBar)
    .toolbarBackground(.visible, for: .navigationBar)
    .toolbar {
      ToolbarItem(placement: .topBarTrailing) {
        Button(copy("support.contact")) {
          composing = false
          openURL(SupportConversation.contactURL) { opened in showAddress = !opened }
        }
      }
    }
    .alert(copy("support.contact"), isPresented: $showAddress) {
      Button(copy("support.copyAddress")) { UIPasteboard.general.string = SupportConversation.address }
      Button(copy("common.close"), role: .cancel) {}
    } message: { Text(verbatim: SupportConversation.address) }
    .onAppear { Analytics.capture("support_opened") }
  }

  private var composer: some View {
    @Bindable var chat = chat
    return VStack(spacing: 6) {
      if chat.question.utf16.count > SupportConversation.maxLength {
        Text("\(chat.question.utf16.count) / \(SupportConversation.maxLength)")
          .font(.footnote).foregroundStyle(palette.danger)
      }
      HStack(alignment: .bottom, spacing: 8) {
        TextField(copy("support.placeholder"), text: $chat.draft, axis: .vertical)
          .lineLimit(1...6)
          .focused($composing)
          .padding(.horizontal, 14)
          .padding(.vertical, 10)
          .background(palette.surface, in: RoundedRectangle(cornerRadius: ShelvrStyle.Radius.card, style: .continuous))
          .accessibilityLabel(copy("support.messageLabel"))
        Button(action: send) {
          Image(systemName: "arrow.up")
            .font(.body.weight(.semibold))
            .foregroundStyle(palette.onInk)
            .frame(width: ShelvrStyle.hitTarget, height: ShelvrStyle.hitTarget)
            .background(palette.ink, in: Circle())
        }
        .accessibilityLabel(copy("feedback.send"))
        .disabled(!chat.canSend)
        .opacity(chat.canSend ? 1 : 0.5)
      }
    }
    .padding(.horizontal, 12)
    .padding(.vertical, 8)
    .background(palette.background)
  }

  private func send() {
    let history = chat.history
    guard let owner = backend.userID, let turn = chat.begin() else { return }
    let session = backend.sessionGeneration
    Task {
      guard backend.userID == owner, backend.sessionGeneration == session else { return chat.cancel(turn.id) }
      do {
        let reply: String? = try await backend.client.action("support:ask", with: [
          "message": turn.question, "history": history.map { $0 as ConvexEncodable? }
        ])
        guard backend.userID == owner, backend.sessionGeneration == session else { return chat.cancel(turn.id) }
        chat.finish(turn.id, with: reply.map(SupportConversation.Outcome.answer) ?? .contact)
        Analytics.capture("support_message_sent", ["char_count": turn.question.utf16.count])
      } catch {
        guard backend.userID == owner, backend.sessionGeneration == session else { return chat.cancel(turn.id) }
        chat.finish(turn.id, with: .failed)
        Analytics.failure("support_send_failed")
      }
    }
  }

  private func bubble(_ text: String, mine: Bool) -> some View {
    let sender = copy(mine ? "support.you" : "support.assistantName")
    return VStack(alignment: mine ? .trailing : .leading, spacing: 4) {
      if !mine {
        Text(sender).font(.caption.weight(.semibold)).foregroundStyle(palette.muted)
      }
      Text(text)
        .textSelection(.enabled)
        .foregroundStyle(mine ? palette.onInk : palette.foreground)
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(mine ? palette.ink : palette.surface, in: RoundedRectangle(cornerRadius: ShelvrStyle.Radius.action, style: .continuous))
    }
    .frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
    .padding(mine ? .leading : .trailing, 48)
    .accessibilityElement(children: .combine)
    .accessibilityLabel("\(sender): \(text)")
  }
}

private struct SupportTyping: View {
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    HStack(spacing: 4) {
      ForEach(0..<3, id: \.self) { index in
        Circle().fill(palette.muted).frame(width: 7, height: 7)
          .phaseAnimator(reduceMotion ? [1.0] : [0.35, 1.0]) { dot, phase in dot.opacity(phase) } animation: { _ in
            .easeInOut(duration: 0.5).delay(Double(index) * 0.15)
          }
      }
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 12)
    .background(palette.surface, in: RoundedRectangle(cornerRadius: ShelvrStyle.Radius.action, style: .continuous))
    .accessibilityElement()
    .accessibilityLabel(copy("support.typing"))
  }
}
