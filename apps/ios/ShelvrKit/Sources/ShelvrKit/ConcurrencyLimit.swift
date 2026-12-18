import Synchronization

public final class ConcurrencyLimit: Sendable {
  public struct Ticket: Hashable, Sendable {
    fileprivate let id: Int
  }

  private struct Waiter {
    let id: Int
    let continuation: CheckedContinuation<Void, any Error>
  }

  private struct State {
    var issued = 0
    var held: Set<Int> = []
    var queue: [Waiter] = []
  }

  private let width: Int
  private let state = Mutex(State())

  public init(width: Int) {
    self.width = max(1, width)
  }

  public var active: Int { state.withLock { $0.held.count } }
  public var waiting: Int { state.withLock { $0.queue.count } }

  public func acquire() async throws -> Ticket {
    let id = state.withLock { state in
      defer { state.issued += 1 }
      return state.issued
    }
    try await withTaskCancellationHandler {
      try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, any Error>) in
        let refused: Bool? = state.withLock { state in
          if Task.isCancelled { return true }
          guard state.held.count < width, state.queue.isEmpty else {
            state.queue.append(Waiter(id: id, continuation: continuation))
            return nil
          }
          state.held.insert(id)
          return false
        }
        switch refused {
        case true?: continuation.resume(throwing: CancellationError())
        case false?: continuation.resume()
        case nil: break
        }
      }
    } onCancel: {
      let withdrawn = state.withLock { state in
        state.queue.firstIndex { $0.id == id }.map { state.queue.remove(at: $0) }
      }
      withdrawn?.continuation.resume(throwing: CancellationError())
    }
    return Ticket(id: id)
  }

  @discardableResult
  public func release(_ ticket: Ticket) -> Bool {
    let (held, next) = state.withLock { state -> (Bool, Waiter?) in
      guard state.held.remove(ticket.id) != nil else { return (false, nil) }
      guard !state.queue.isEmpty else { return (true, nil) }
      let next = state.queue.removeFirst()
      state.held.insert(next.id)
      return (true, next)
    }
    next?.continuation.resume()
    return held
  }
}
