import ConvexMobile
import ShelvrKit
import SwiftUI

nonisolated struct SupportThread: Decodable, Equatable {
  nonisolated struct Message: Decodable, Equatable, Identifiable {
    let id: String
    let author: String
    let body: String
    let sentAt: Double
  }
  let mode: String
  let teamUntil: Double?
  let canHandoff: Bool
  let delivery: String?
  let messages: [Message]
  let unread: Int

  func isTeam(at now: Date) -> Bool {
    mode != "bot" && (teamUntil ?? .infinity) > now.timeIntervalSince1970 * 1000
  }
}

struct SupportChatView: View {
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @State private var thread: SupportThread?
  @State private var loadFailed = false
  @State private var retry = 0
  @Environment(\.scenePhase) private var phase
  @State private var draft = SupportDraft()
  @State private var visibleReply: String?
  @State private var expiredUntil: Double?
  @State private var sending = false
  @State private var sendFailed = false
  @State private var waitedOutReply: String?
  @FocusState private var composing: Bool

  static let email = URL(string: "mailto:ashish921998@zohomail.in?subject=Shelvr%20Support")!
  private static let maxLength = 2000
  private static let replyWait: Duration = .seconds(60)

  private var awaitingBot: Bool {
    guard let thread, !teamMode, let last = thread.messages.last, last.author == "user" else { return false }
    return waitedOutReply != last.id
  }

  private var teamMode: Bool {
    guard let thread, thread.teamUntil != expiredUntil else { return false }
    return thread.isTeam(at: .now)
  }

  private var latestUnread: String? {
    guard let thread, thread.unread > 0 else { return nil }
    return thread.messages.last(where: { $0.author == "team" })?.id
  }

  private var readTarget: String? {
    phase == .active && visibleReply == latestUnread ? visibleReply : nil
  }

  private var trimmedDraft: String { draft.text.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    ScrollViewReader { proxy in
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 12) {
          intro
          if let thread {
            ForEach(thread.messages) { message in
              SupportBubble(message: message)
                .onScrollVisibilityChange(threshold: 0.01) { visible in
                  if visible && message.id == latestUnread { visibleReply = message.id }
                  if !visible && visibleReply == message.id { visibleReply = nil }
                }
                .id(message.id)
            }
          } else if loadFailed {
            VStack(alignment: .leading, spacing: 8) {
              Text(copy("support.loadFailed")).foregroundStyle(palette.muted)
              Button(copy("common.retry")) { retry += 1 }
            }
          } else {
            ProgressView().frame(maxWidth: .infinity)
          }
          if awaitingBot { SupportTyping().id("typing") }
          if teamMode && thread?.delivery != "unavailable" {
            handoffBanner
              .font(.footnote)
              .foregroundStyle(palette.muted)
              .frame(maxWidth: .infinity)
              .multilineTextAlignment(.center)
              .padding(.top, 4)
              .id("team")
          }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
      }
      .scrollDismissesKeyboard(.immediately)
      .simultaneousGesture(TapGesture().onEnded { composing = false })
      .defaultScrollAnchor(.bottom)
      .onChange(of: thread?.messages.last?.id) { _, id in
        guard let id else { return }
        withAnimation(.snappy) { proxy.scrollTo(id, anchor: .bottom) }
      }
      .onChange(of: teamMode) { _, team in
        guard team else { return }
        withAnimation(.snappy) { proxy.scrollTo("team", anchor: .bottom) }
      }
    }
    .safeAreaInset(edge: .bottom) { composer }
    .background(palette.background.ignoresSafeArea())
    .navigationTitle(copy("support.title"))
    .toolbarTitleDisplayMode(.inline)
    .toolbarBackground(palette.background, for: .navigationBar)
    .toolbarBackground(.visible, for: .navigationBar)
    .toolbar {
      if !teamMode {
        ToolbarItem(placement: .topBarTrailing) {
          if thread?.canHandoff == false || loadFailed {
            Link(copy("support.email"), destination: Self.email)
          } else {
            Button(copy("support.talkToPerson"), action: requestHuman)
              .disabled(sending || thread == nil)
          }
        }
      }
    }
    .onAppear { Analytics.capture("support_opened") }
    .task(id: retry) {
      loadFailed = false
      do {
        for try await fetched in backend.query("support:thread", as: SupportThread.self, live: true) {
          thread = fetched
        }
      } catch { if !Task.isCancelled { loadFailed = true } }
    }
    .task(id: readTarget) {
      guard let id = readTarget else { return }
      do { try await backend.client.mutation("support:markRead", with: ["messageId": id]) }
      catch { if !Task.isCancelled { Analytics.failure("support_read_failed") } }
    }
    .task(id: thread?.teamUntil) {
      guard let until = thread?.teamUntil else { return }
      let delay = until / 1000 - Date.now.timeIntervalSince1970
      if delay > 0 { try? await Task.sleep(for: .seconds(delay)) }
      if !Task.isCancelled { expiredUntil = until }
    }
    .task(id: thread?.messages.last?.id) {
      guard let last = thread?.messages.last, last.author == "user" else { return }
      let age = Date.now.timeIntervalSince1970 - last.sentAt / 1000
      let remaining = Self.replyWait - .seconds(max(0, age))
      if remaining > .zero { try? await Task.sleep(for: remaining) }
      guard !Task.isCancelled else { return }
      waitedOutReply = last.id
    }
  }

  @ViewBuilder private var handoffBanner: some View {
    switch thread?.delivery {
    case "sent": Text(copy("support.teamBanner"))
    case "pending": Text(copy("support.pending"))
    default:
      VStack {
        Text(copy("support.unavailable"))
        Link(copy("support.email"), destination: Self.email)
          .font(.body.weight(.semibold)).frame(minHeight: ShelvrStyle.hitTarget)
      }
    }
  }

  private var intro: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(copy("support.intro"))
      Text(copy("support.aiNotice")).font(.footnote).foregroundStyle(palette.muted)
    }
    .padding(14)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(palette.surface, in: RoundedRectangle(cornerRadius: ShelvrStyle.Radius.card, style: .continuous))
  }

  private var composer: some View {
    VStack(spacing: 6) {
      if sendFailed {
        Text(copy("support.sendFailed")).font(.footnote).foregroundStyle(palette.danger)
      }
      if teamMode && thread?.delivery == "unavailable" {
        handoffBanner
      } else {
        messageField
      }
    }
    .padding(.horizontal, 12)
    .padding(.vertical, 8)
    .background(palette.background)
  }

  private var messageField: some View {
    HStack(alignment: .bottom, spacing: 8) {
      TextField(copy("support.placeholder"), text: $draft.text, axis: .vertical)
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
          .frame(width: 38, height: 38)
          .background(palette.ink, in: Circle())
      }
      .accessibilityLabel(copy("feedback.send"))
      .disabled(sending || trimmedDraft.isEmpty || draft.text.utf16.count > Self.maxLength || thread == nil)
      .opacity(sending || trimmedDraft.isEmpty ? 0.5 : 1)
    }
  }

  nonisolated private static func clientContext(_ variant: String) -> [String: ConvexEncodable?] {
    ["platform": "ios", "buildVariant": variant,
     "appVersion": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String]
  }

  private func send() {
    guard !sending, let owner = backend.userID else { return }
    let session = backend.sessionGeneration
    let revision = draft.revision
    let content = trimmedDraft
    guard !content.isEmpty else { return }
    sending = true; sendFailed = false
    let variant = backend.environment.variant.rawValue
    Task {
      defer { sending = false }
      do {
        var args = Self.clientContext(variant)
        args["message"] = content
        nonisolated struct Receipt: Decodable { let mode: String }
        let receipt: Receipt = try await backend.client.mutation("support:send", with: args)
        guard !Task.isCancelled, backend.userID == owner, backend.sessionGeneration == session else { return }
        Analytics.capture("support_message_sent", ["char_count": content.utf16.count, "mode": receipt.mode])
        draft.acknowledge(revision)
      } catch {
        guard !Task.isCancelled, backend.userID == owner, backend.sessionGeneration == session else { return }
        Analytics.failure("support_send_failed")
        sendFailed = true
      }
    }
  }

  private func requestHuman() {
    guard !sending else { return }
    sending = true; sendFailed = false
    composing = false
    let variant = backend.environment.variant.rawValue
    Task {
      defer { sending = false }
      do {
        try await backend.client.mutation("support:requestHuman", with: Self.clientContext(variant))
        Analytics.capture("support_human_requested")
      } catch {
        Analytics.failure("support_handoff_failed")
        sendFailed = true
      }
    }
  }
}

private struct SupportBubble: View {
  let message: SupportThread.Message
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette

  private var mine: Bool { message.author == "user" }
  private var sender: String {
    switch message.author {
    case "user": copy("support.you")
    case "team": copy("support.teamName")
    default: copy("support.assistantName")
    }
  }

  var body: some View {
    VStack(alignment: mine ? .trailing : .leading, spacing: 4) {
      if !mine {
        Text(sender).font(.caption.weight(.semibold)).foregroundStyle(palette.muted)
      }
      Text(message.body)
        .textSelection(.enabled)
        .foregroundStyle(mine ? palette.onInk : palette.foreground)
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(mine ? palette.ink : palette.surface, in: RoundedRectangle(cornerRadius: ShelvrStyle.Radius.action, style: .continuous))
    }
    .frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
    .padding(mine ? .leading : .trailing, 48)
    .accessibilityElement(children: .combine)
    .accessibilityLabel("\(sender): \(message.body)")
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
