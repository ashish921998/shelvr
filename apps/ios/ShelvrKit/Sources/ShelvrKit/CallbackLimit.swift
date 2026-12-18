import Synchronization

public struct CallbackTimedOut: Error {}
public struct CallbackLimitClosed: Error {
  public init() {}
}

public final class CallbackLimit: Sendable {
  private struct Counts {
    var running = 0
    var abandoned = 0
  }

  private let slots: ConcurrencyLimit
  private let abandonLimit: Int
  private let counts = Mutex(Counts())

  public init(width: Int, abandonLimit: Int) {
    slots = ConcurrencyLimit(width: width)
    self.abandonLimit = max(1, abandonLimit)
  }

  public var running: Int { counts.withLock { $0.running } }
  public var abandoned: Int { counts.withLock { $0.abandoned } }
  public var waiting: Int { slots.waiting }
  public var isClosed: Bool { counts.withLock { $0.abandoned >= abandonLimit } }

  public func run<Value: Sendable>(
    timeout: Duration,
    isolation: isolated (any Actor)? = #isolation,
    _ start: (_ finish: @escaping @Sendable (Result<Value, any Error>) -> Void) -> Void
  ) async throws -> Value {
    guard !isClosed else { throw CallbackLimitClosed() }
    let ticket = try await slots.acquire()
    guard !isClosed else {
      slots.release(ticket)
      throw CallbackLimitClosed()
    }
    let call = Call<Value>()
    return try await withTaskCancellationHandler {
      try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Value, any Error>) in
        guard call.wait(continuation) else {
          slots.release(ticket)
          return
        }
        counts.withLock { $0.running += 1 }
        let timer = Task { [self] in
          do { try await Task.sleep(for: timeout) } catch { return }
          guard let waiting = call.take(countAbandoned) else { return }
          slots.release(ticket)
          waiting.resume(throwing: CallbackTimedOut())
        }
        start { [self] result in
          guard call.answer() else { return }
          timer.cancel()
          guard let waiting = call.take() else {
            counts.withLock {
              $0.running -= 1
              $0.abandoned -= 1
            }
            return
          }
          counts.withLock { $0.running -= 1 }
          slots.release(ticket)
          waiting.resume(with: result)
        }
      }
    } onCancel: {
      guard let waiting = call.take(countAbandoned) else { return }
      slots.release(ticket)
      waiting.resume(throwing: CancellationError())
    }
  }

  private func countAbandoned() {
    counts.withLock { $0.abandoned += 1 }
  }
}

private final class Call<Value: Sendable>: Sendable {
  private enum State {
    case idle
    case waiting(CheckedContinuation<Value, any Error>)
    case done
  }

  private let state = Mutex(State.idle)
  private let answered = Atomic(false)

  func answer() -> Bool {
    !answered.exchange(true, ordering: .relaxed)
  }

  func wait(_ continuation: CheckedContinuation<Value, any Error>) -> Bool {
    let ready = state.withLock { state -> Bool in
      guard case .idle = state else { return false }
      state = .waiting(continuation)
      return true
    }
    if !ready { continuation.resume(throwing: CancellationError()) }
    return ready
  }

  func take(_ taken: () -> Void = {}) -> CheckedContinuation<Value, any Error>? {
    state.withLock { state in
      defer { state = .done }
      guard case .waiting(let continuation) = state else { return nil }
      taken()
      return continuation
    }
  }
}
