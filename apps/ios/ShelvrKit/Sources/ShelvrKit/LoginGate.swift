import Combine
import Synchronization

final class LoginGate: Sendable {
  private let state = Mutex<(holds: Int, waiting: [CheckedContinuation<Void, Never>])>((0, []))

  var isHolding: Bool { state.withLock { $0.holds > 0 } }

  func hold() { state.withLock { $0.holds += 1 } }

  func release() {
    let waiting: [CheckedContinuation<Void, Never>] = state.withLock { state in
      state.holds -= 1
      guard state.holds == 0 else { return [] }
      defer { state.waiting = [] }
      return state.waiting
    }
    for waiter in waiting { waiter.resume() }
  }

  func wait() async {
    await withCheckedContinuation { waiter in
      let holding = state.withLock { state in
        if state.holds > 0 { state.waiting.append(waiter) }
        return state.holds > 0
      }
      if !holding { waiter.resume() }
    }
  }

  func after<P: Publisher>(_ upstream: P) -> AnyPublisher<P.Output, P.Failure> {
    Deferred {
      guard self.isHolding else { return upstream.eraseToAnyPublisher() }
      return Future<Void, P.Failure> { opened in
        nonisolated(unsafe) let opened = opened
        Task { await self.wait(); opened(.success(())) }
      }
      .flatMap { _ in upstream }
      .eraseToAnyPublisher()
    }
    .eraseToAnyPublisher()
  }
}
