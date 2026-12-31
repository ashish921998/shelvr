import Observation

@MainActor @Observable public final class ShareSheetSession {
  public struct Button: Equatable {
    public let action: ShareSheetState.Action
    fileprivate let attempt: Int
  }

  public var state: ShareSheetState {
    get { current }
    set { if !closed { current = newValue } }
  }
  private var current = ShareSheetState.reading
  public private(set) var closed = false
  public private(set) var pinsChecked = false
  private var attempt = 0
  private var client: ShareLinkClient?
  @ObservationIgnored private(set) var polling: Task<Void, Never>?
  @ObservationIgnored private(set) var timeout: Task<Void, Never>?
  @ObservationIgnored private(set) var pinCheck: Task<Void, Never>?
  private let voiceOver: () -> Bool
  private let onClose: () -> Void
  private let now: () -> ContinuousClock.Instant
  private let sleepUntil: (ContinuousClock.Instant) async throws -> Void

  public convenience init(voiceOver: @escaping () -> Bool, onClose: @escaping () -> Void) {
    self.init(voiceOver: voiceOver, onClose: onClose, now: { .now },
      sleepUntil: { try await Task.sleep(until: $0, clock: .continuous) })
  }

  init(voiceOver: @escaping () -> Bool, onClose: @escaping () -> Void,
    now: @escaping () -> ContinuousClock.Instant,
    sleepUntil: @escaping (ContinuousClock.Instant) async throws -> Void) {
    self.voiceOver = voiceOver
    self.onClose = onClose
    self.now = now
    self.sleepUntil = sleepUntil
  }

  public func detail(_ copy: Copy) -> String? { state.detail(copy, pinsChecked: pinsChecked) }

  public var button: Button? {
    closed ? nil : state.action.map { Button(action: $0, attempt: attempt) }
  }

  public func dispatch(_ tapped: Button, publish: () -> Void, retryInput: () -> Void, seePlans: (String) -> Void) {
    guard tapped == button else { return }
    switch tapped.action {
    case .publish: publish()
    case .retryInput: retryInput()
    case .seePlans(let id): seePlans(id)
    case .checkAgain(let id):
      guard let client else { return }
      check(id, client: client)
    case .done: close()
    }
  }

  public func plansOpened(_ opened: Bool, for operationID: String) {
    if opened { close() } else { state = .needsPro(operationID: operationID, openFailed: true) }
  }

  public func close() {
    guard !closed else { return }
    closed = true
    polling?.cancel()
    timeout?.cancel()
    pinCheck?.cancel()
    onClose()
  }

  public func accepted(_ id: String, client: ShareLinkClient) {
    guard !closed, case .sending = state else { return }
    self.client = client
    check(id, client: client)
  }

  private func check(_ id: String, client: ShareLinkClient) {
    guard client.isCurrentOwner else { close(); return }
    attempt += 1
    pinCheck?.cancel()
    pinsChecked = false
    state = .checking(operationID: id)
    let started = now()
    let deadline = started.advanced(by: .seconds(20))
    timeout = Task {
      do { try await sleepUntil(deadline) } catch { return }
      guard !Task.isCancelled else { return }
      expire(client)
    }
    polling = Task {
      while !Task.isCancelled {
        let requested = now()
        guard requested < deadline else { expire(client); return }
        let next = await state.poll(using: client)
        guard !Task.isCancelled else { return }
        guard client.isCurrentOwner else { close(); return }
        let received = now()
        guard received < deadline else { expire(client); return }
        state = next
        guard case .finding(_, let result) = next else { break }
        let awaitingFirstNames = result.spots.count < 2 && received < started.advanced(by: .seconds(2))
        let nextCheck = (awaitingFirstNames ? requested : received).advanced(by: .milliseconds(500))
        if nextCheck > received {
          do { try await sleepUntil(nextCheck) } catch { return }
        }
      }
      guard !Task.isCancelled else { return }
      timeout?.cancel()
      if state.autoCloses(voiceOver: voiceOver()) {
        let closesAt = now().advanced(by: .seconds(4))
        await withDiscardingTaskGroup { group in
          group.addTask { _ = await self.awaitPins(id, client: client, until: closesAt) { $0.autoCloses(voiceOver: false) } }
          do { try await sleepUntil(closesAt) } catch { return }
          if !Task.isCancelled && !voiceOver() { close() }
          group.cancelAll()
        }
      } else {
        let until = now().advanced(by: .seconds(15))
        pinCheck = Task { if await awaitPins(id, client: client, until: until, keeping: { _ in true }) { pinsChecked = true } }
      }
    }
  }

  private func awaitPins(_ id: String, client: ShareLinkClient, until closesAt: ContinuousClock.Instant,
    keeping keeps: (ShareSheetState) -> Bool) async -> Bool {
    while case .found(let shown) = state, shown.awaitsPins {
      do { try await sleepUntil(now().advanced(by: .milliseconds(500))) } catch { return false }
      guard now() < closesAt else { return !Task.isCancelled }
      let next = try? await client.result(id)
      guard !Task.isCancelled, client.isCurrentOwner else { return false }
      guard let next else { continue }
      let located = ShareSheetState.checking(operationID: id).received(next)
      guard case .found = located, keeps(located) else { return false }
      state = located
    }
    return false
  }

  private func expire(_ client: ShareLinkClient) {
    guard client.isCurrentOwner else { close(); return }
    polling?.cancel()
    timeout?.cancel()
    state = state.atDeadline
  }
}
