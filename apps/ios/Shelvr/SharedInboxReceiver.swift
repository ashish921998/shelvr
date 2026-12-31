import CoreFoundation
import ShelvrInbox
import ShelvrKit
import SwiftUI
import UIKit
import UniformTypeIdentifiers

struct WaitingShares {
  var waiting: ShareInbox.Waiting?
  var seePlans: () -> Void = {}
  var dismiss: () -> Void = {}
  var release: (PlanAccess.SavingRoom) -> Void = { _ in }
}

extension EnvironmentValues {
  @Entry var waitingShares = WaitingShares()
}

struct SharedInboxReceiver: ViewModifier {
  @Binding var plansRequest: String?
  let reveal: (AppLink) -> Void
  @Environment(Backend.self) private var backend
  @Environment(\.scenePhase) private var phase
  @Environment(\.copy) private var copy
  @State private var failure: ShareInboxProcessor.Failure?
  @State private var billing: BillingDestination?
  @State private var retryAfterBilling = false
  @State private var lookup: Task<Void, Never>?
  @State private var unrevealed: [Shared] = []
  @State private var waiting: ShareInbox.Waiting?
  @State private var savingRoom: PlanAccess.SavingRoom?

  private typealias Shared = (operationID: String, itemID: String?)

  func body(content: Content) -> some View {
    content
      .environment(\.waitingShares, WaitingShares(waiting: waiting, seePlans: showPlans, dismiss: dismissWaiting, release: release))
      .onChange(of: phase) { _, phase in
        if phase == .background { lookup?.cancel() }
        InboxSignal.shared.updatePhase(phase)
      }
      .onChange(of: backend.status, initial: true) { syncOwner() }
      .onChange(of: backend.userID) {
        lookup?.cancel()
        failure = nil
        unrevealed = []
        waiting = nil
        savingRoom = nil
        retryAfterBilling = false
        billing = nil
        syncOwner()
      }
      .onChange(of: plansRequest) {
        guard plansRequest != nil else { return }
        guard billing == nil else { plansRequest = nil; return }
        failure = nil
        InboxSignal.shared.wake()
      }
      .task(id: phase == .active ? backend.userID : nil) {
        guard phase == .active, let owner = backend.userID else { return }
        do { try await backend.prepareShare(owner: owner) }
        catch { if !Task.isCancelled { Analytics.failure("share_credential_setup_failed") } }
      }
      .task { await receive() }
      .sheet(item: $billing, onDismiss: {
        if retryAfterBilling {
          retryAfterBilling = false
          InboxSignal.shared.wake()
        }
      }) { destination in
        BillingSheet(destination: destination, placement: "share", confirmed: {
          release(.init(pro: true, freeSaves: 0))
          retryAfterBilling = true
        })
      }
      .alert(copy("share.singleFailure"), isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
        if let failure, failure.canRecoverNote, let share = failure.share {
          Button(copy("share.copyNote")) { copyRecoveredNote(share) }
        } else if failure?.canRetry != false {
          Button(copy("common.tryAgain")) { failure = nil; InboxSignal.shared.wake() }
        }
        if let failure, !failure.canRecoverNote, let share = failure.share {
          Button(copy("common.delete"), role: .destructive) {
            try? share.discard()
            InboxSignal.shared.wake()
          }
        }
        Button(copy("common.close"), role: .cancel) {}
      } message: {
        if let failure { Text(copy(failure.copyKey)) }
      }
  }

  private func showPlans() {
    plansRequest = nil
    PaywallFunnel.shared.block("share")
    billing = .paywall
  }

  private func readWaiting() {
    waiting = backend.userID.flatMap { ShareInbox.system()?.waiting(owner: $0) }
  }

  private func dismissWaiting() {
    guard let owner = backend.userID else { return }
    do { try ShareInbox.system()?.dismissWaiting(owner: owner) }
    catch { Analytics.failure("share_inbox_dismiss_failed") }
    readWaiting()
  }

  private func release(_ room: PlanAccess.SavingRoom) {
    guard let owner = backend.userID else { return }
    savingRoom = room
    do {
      if try ShareInbox.system()?.release(owner: owner, pro: room.pro, freeSaves: room.freeSaves) == true {
        InboxSignal.shared.wake()
      }
    } catch { Analytics.failure("share_inbox_release_failed") }
  }

  private func releaseOnceSettled() {
    Task {
      try? await Task.sleep(for: .seconds(1))
      if let savingRoom { release(savingRoom) }
    }
  }

  private func copyRecoveredNote(_ share: PendingShare) {
    guard let owner = backend.userID else { return }
    let copied = try? share.copyAndRemoveNote(for: owner) { text in
      guard !SiriText.fitsLibrary(text) else { return false }
      UIPasteboard.general.setItems([[UTType.utf8PlainText.identifier: text]], options: [.localOnly: true])
      return UIPasteboard.general.string == text
    }
    if copied == true { failure = nil; InboxSignal.shared.wake() }
  }

  private func syncOwner() {
    if let inbox = ShareInbox.system(), backend.status == .signedOut || backend.userID != nil {
      do { try ShareInboxProcessor(inbox: inbox, backend: backend).updateOwner() }
      catch { Analytics.failure("share_inbox_owner_update_failed") }
    }
    InboxSignal.shared.wake()
  }

  private func capture(_ event: ShareInboxProcessor.Event) {
    switch event {
    case .started(let attempt):
      Analytics.capture("save_attempt_started", ["save_kind": attempt.kind, "save_source": attempt.source.rawValue,
        "operation_id": attempt.operationID])
    case .failed(let attempt, let failure):
      Analytics.capture("save_failed", ["save_kind": attempt.kind, "save_source": attempt.source.rawValue,
        "operation_id": attempt.operationID, "stage": failure.stage])
      if attempt.kind == "image" {
        Analytics.capture("images_save_failed", ["reason": failure.imageReason, "image_count": 1])
      }
    case .saved(let count):
      Analytics.capture("shared_content_saved", ["item_count": count])
      if let resumed = PaywallFunnel.shared.resume("share") { Analytics.capture("paywall_blocked_action_resumed", resumed) }
    case .linkShared: break
    }
  }

  private func lookUp(_ shared: [Shared], owner: String) {
    lookup?.cancel()
    unrevealed += shared
    let newestFirst = Array(unrevealed.reversed())
    lookup = Task {
      await SaveSpotReveal.lookUp(newestFirst, deadline: .seconds(10),
        attempt: { try await openReveal($0, owner: owner, open: $1) },
        failed: { Analytics.failure("share_reveal_lookup_failed") },
        settled: { shared in unrevealed.removeAll { $0.operationID == shared.operationID } })
    }
  }

  private func openReveal(_ shared: Shared, owner: String, open: () -> Bool) async throws {
    var id = shared.itemID
    if id == nil {
      for try await found in backend.query("items:itemForOperation", with: ["operationId": shared.operationID],
        as: String?.self) { id = found; break }
    }
    guard let id else { return }
    var unmapped: [String]?
    for try await save in backend.librarySave(id: id) {
      guard backend.userID == owner else { return }
      if unmapped == nil, save?.status == "ready", SaveSpotReveal.lookup(save) == .wait {
        for try await listed in backend.placesForSave(id) { unmapped = SaveSpotReveal.unmapped(listed?.places ?? []); break }
        guard backend.userID == owner else { return }
      }
      switch SaveSpotReveal.lookup(save, unmapped: unmapped ?? []) {
      case .wait: continue
      case .skip: return
      case .open:
        guard let link = AppLink("/spots/\(id)?source=share"), open() else { return }
        reveal(link)
        return
      }
    }
  }

  private func receive() async {
    guard let inbox = ShareInbox.system() else { return }
    let processor = ShareInboxProcessor(inbox: inbox, backend: backend)
    for await currentPhase in InboxSignal.shared.events(initialPhase: phase) {
      guard !Task.isCancelled else { return }
      guard backend.status != .signedOut else { try? processor.updateOwner(); continue }
      guard currentPhase == .active, failure == nil, billing == nil, let owner = backend.userID else { continue }
      var shared: [Shared] = []
      var savedAny = false
      let request = plansRequest
      let roomAtStart = savingRoom
      readWaiting()
      do {
        let result = try await processor.drain(owner: owner, analyticsSessionID: Analytics.sessionID,
          deliverSiri: SiriInboxDelivery(backend: backend).send, observe: { event in
            capture(event)
            if case .saved = event { savedAny = true }
            if case let .linkShared(operationID, itemID) = event { shared.append((operationID, itemID)) }
          })
        if !Task.isCancelled, backend.userID == owner {
          readWaiting()
          switch PlansRequest(requested: plansRequest, atStart: request, refused: waiting?.operationIDs ?? []) {
          case .showPlans: showPlans()
          case .retryFirst: break
          case .showFailure: failure = result; plansRequest = nil
          }
        }
      }
      catch ShareInboxError.ownerChanged {}
      catch where !Task.isCancelled && backend.userID == owner {
        if plansRequest == request { failure = .init(); plansRequest = nil }
      }
      catch {}
      guard !Task.isCancelled, backend.userID == owner else { continue }
      if savedAny || savingRoom != roomAtStart { releaseOnceSettled() }
      if InboxSignal.shared.phase == .background {
        unrevealed += shared
        lookup?.cancel()
      } else if !shared.isEmpty || lookup?.isCancelled != false && !unrevealed.isEmpty {
        lookUp(shared, owner: owner)
      }
    }
  }
}

@MainActor private final class InboxSignal {
  static let shared = InboxSignal()
  private var continuation: AsyncStream<ScenePhase>.Continuation?
  private(set) var phase = ScenePhase.inactive

  private init() {
    CFNotificationCenterAddObserver(CFNotificationCenterGetDarwinNotifyCenter(),
      Unmanaged.passUnretained(self).toOpaque(), { _, _, _, _, _ in
        Task { @MainActor in InboxSignal.shared.wake() }
      }, ShareInbox.notification as CFString, nil, .deliverImmediately)
  }

  func events(initialPhase: ScenePhase) -> AsyncStream<ScenePhase> {
    continuation?.finish()
    let pair = AsyncStream<ScenePhase>.makeStream(bufferingPolicy: .bufferingNewest(1))
    continuation = pair.continuation
    updatePhase(initialPhase)
    return pair.stream
  }

  func updatePhase(_ phase: ScenePhase) {
    self.phase = phase
    wake()
  }

  func wake() { continuation?.yield(phase) }
}
