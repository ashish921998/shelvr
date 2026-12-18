public struct CallbackTimedOut: Error {}

@MainActor public final class CallbackLimit {
  private let width: Int
  private var issued = 0
  private var held: Set<Int> = []
  private var queue: [(id: Int, continuation: CheckedContinuation<Void, any Error>)] = []
  private var callers: [Int: (any Error) -> Void] = [:]

  public init(width: Int) {
    self.width = max(1, width)
  }

  public var busy: Int { held.count }
  public var waiting: Int { queue.count }

  public func run<Value: Sendable>(
    timeout: Duration,
    _ start: (_ finish: @escaping @Sendable (Result<Value, any Error>) -> Void) -> Void
  ) async throws -> Value {
    let id = issued
    issued += 1
    let deadline = ContinuousClock.now + timeout
    let timer = Task { [weak self] in
      do { try await Task.sleep(until: deadline) } catch { return }
      self?.fail(id, with: CallbackTimedOut())
    }
    defer { timer.cancel() }
    return try await withTaskCancellationHandler {
      try Task.checkCancellation()
      try await slot(for: id)
      guard !Task.isCancelled, ContinuousClock.now < deadline else {
        answer(id)
        throw Task.isCancelled ? CancellationError() : CallbackTimedOut()
      }
      return try await withCheckedThrowingContinuation { continuation in
        callers[id] = { continuation.resume(throwing: $0) }
        start { result in
          Task { @MainActor in
            if self.answer(id) { continuation.resume(with: result) }
          }
        }
      }
    } onCancel: {
      Task { @MainActor in self.fail(id, with: CancellationError()) }
    }
  }

  private func slot(for id: Int) async throws {
    if held.count < width, queue.isEmpty {
      held.insert(id)
      return
    }
    try await withCheckedThrowingContinuation { queue.append((id, $0)) }
  }

  @discardableResult
  private func answer(_ id: Int) -> Bool {
    guard held.remove(id) != nil else { return false }
    while held.count < width, !queue.isEmpty {
      let next = queue.removeFirst()
      held.insert(next.id)
      next.continuation.resume()
    }
    return callers.removeValue(forKey: id) != nil
  }

  private func fail(_ id: Int, with error: any Error) {
    if let index = queue.firstIndex(where: { $0.id == id }) {
      queue.remove(at: index).continuation.resume(throwing: error)
    } else {
      callers.removeValue(forKey: id)?(error)
    }
  }
}
