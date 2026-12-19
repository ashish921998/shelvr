import Synchronization
import Testing
@testable import ShelvrKit

private final class Callbacks: Sendable {
  private let finishes = Mutex<[@Sendable (Result<Int, any Error>) -> Void]>([])
  var count: Int { finishes.withLock { $0.count } }
  func keep(_ finish: @escaping @Sendable (Result<Int, any Error>) -> Void) { finishes.withLock { $0.append(finish) } }
  func answer(_ index: Int, with value: Int) {
    let finish = finishes.withLock { $0[index] }
    finish(.success(value))
  }
}

@MainActor private func soon(within limit: Duration = .seconds(5), _ condition: () -> Bool) async -> Bool {
  let deadline = ContinuousClock.now + limit
  while !condition() {
    guard ContinuousClock.now < deadline else { return false }
    await Task.yield()
  }
  return true
}

@MainActor private func hold(_ limit: CallbackLimit, _ callbacks: Callbacks, timeout: Duration = .seconds(30)) -> Task<Int, any Error> {
  Task { try await limit.run(timeout: timeout) { finish in callbacks.keep(finish) } }
}

@MainActor struct CallbackLimitTests {
  @Test func anAnswerInTimeIsReturnedAndFreesItsSlot() async throws {
    let limit = CallbackLimit(width: 1)
    let first = try await limit.run(timeout: .seconds(30)) { finish in finish(.success(7)) }
    let second = try await limit.run(timeout: .seconds(30)) { finish in finish(.success(8)) }
    #expect(first == 7)
    #expect(second == 8)
    #expect(limit.busy == 0)
  }

  @Test func callersWaitInArrivalOrderUntilASlotFrees() async throws {
    let limit = CallbackLimit(width: 1)
    let callbacks = Callbacks()
    let first = hold(limit, callbacks)
    try #require(await soon { callbacks.count == 1 })
    let second = hold(limit, callbacks)
    try #require(await soon { limit.waiting == 1 })
    let third = hold(limit, callbacks)
    try #require(await soon { limit.waiting == 2 })
    #expect(callbacks.count == 1)
    callbacks.answer(0, with: 1)
    try #require(await soon { callbacks.count == 2 })
    #expect(limit.waiting == 1)
    callbacks.answer(1, with: 2)
    try #require(await soon { callbacks.count == 3 })
    callbacks.answer(2, with: 3)
    #expect(try await [first.value, second.value, third.value] == [1, 2, 3])
    #expect(limit.busy == 0)
  }

  @Test func aCallbackThatNeverAnswersTimesOutButKeepsItsSlotUntilItAnswers() async throws {
    let limit = CallbackLimit(width: 1)
    let callbacks = Callbacks()
    let hung = hold(limit, callbacks, timeout: .milliseconds(50))
    await #expect(throws: CallbackTimedOut.self) { try await hung.value }
    #expect(limit.busy == 1)
    let next = hold(limit, callbacks)
    try #require(await soon { limit.waiting == 1 })
    callbacks.answer(0, with: 1)
    try #require(await soon { callbacks.count == 2 })
    callbacks.answer(1, with: 2)
    #expect(try await next.value == 2)
    #expect(limit.busy == 0)
  }

  @Test func theTimeoutCountsTimeSpentWaitingForASlot() async throws {
    let limit = CallbackLimit(width: 1)
    let callbacks = Callbacks()
    _ = hold(limit, callbacks)
    try #require(await soon { callbacks.count == 1 })
    let queued = hold(limit, callbacks, timeout: .milliseconds(50))
    await #expect(throws: CallbackTimedOut.self) { try await queued.value }
    #expect(limit.waiting == 0)
    callbacks.answer(0, with: 1)
    try #require(await soon { limit.busy == 0 })
    #expect(callbacks.count == 1)
  }

  @Test func aCallerCancelledWhileRunningFailsAndItsLateAnswerFreesTheSlot() async throws {
    let limit = CallbackLimit(width: 1)
    let callbacks = Callbacks()
    let running = hold(limit, callbacks)
    try #require(await soon { callbacks.count == 1 })
    running.cancel()
    await #expect(throws: CancellationError.self) { try await running.value }
    #expect(limit.busy == 1)
    callbacks.answer(0, with: 1)
    #expect(await soon { limit.busy == 0 })
  }

  @Test func aCallerCancelledWhileQueuedNeverStarts() async throws {
    let limit = CallbackLimit(width: 1)
    let callbacks = Callbacks()
    _ = hold(limit, callbacks)
    try #require(await soon { callbacks.count == 1 })
    let queued = hold(limit, callbacks)
    try #require(await soon { limit.waiting == 1 })
    queued.cancel()
    await #expect(throws: CancellationError.self) { try await queued.value }
    #expect(limit.waiting == 0)
    callbacks.answer(0, with: 1)
    try #require(await soon { limit.busy == 0 })
    #expect(callbacks.count == 1)
  }

  @Test func aCallerCancelledAsItsSlotFreesNeverStartsAndFreesTheSlot() async throws {
    let limit = CallbackLimit(width: 1)
    let callbacks = Callbacks()
    let first = hold(limit, callbacks)
    try #require(await soon { callbacks.count == 1 })
    let queued = hold(limit, callbacks)
    try #require(await soon { limit.waiting == 1 })
    callbacks.answer(0, with: 1)
    queued.cancel()
    #expect(try await first.value == 1)
    await #expect(throws: CancellationError.self) { try await queued.value }
    #expect(await soon { limit.busy == 0 })
    #expect(callbacks.count == 1)
  }

  @Test func aCallerWhoseDeadlinePassesAsItsSlotFreesNeverStartsAndFreesTheSlot() async throws {
    let limit = CallbackLimit(width: 1)
    let callbacks = Callbacks()
    let first = hold(limit, callbacks)
    try #require(await soon { callbacks.count == 1 })
    let queued = hold(limit, callbacks, timeout: .milliseconds(100))
    try #require(await soon { limit.waiting == 1 })
    callbacks.answer(0, with: 1)
    let blockedUntil = ContinuousClock.now + .milliseconds(300)
    while ContinuousClock.now < blockedUntil {}
    #expect(try await first.value == 1)
    await #expect(throws: CallbackTimedOut.self) { try await queued.value }
    #expect(await soon { limit.busy == 0 })
    #expect(callbacks.count == 1)
  }

  @Test func anAlreadyCancelledCallerNeverStarts() async {
    let limit = CallbackLimit(width: 1)
    let callbacks = Callbacks()
    let task = Task {
      withUnsafeCurrentTask { $0?.cancel() }
      return try await limit.run(timeout: .seconds(30)) { finish in callbacks.keep(finish) }
    }
    await #expect(throws: CancellationError.self) { try await task.value }
    #expect(callbacks.count == 0)
    #expect(limit.busy == 0)
  }

  @Test func anAnswerGivenTwiceSettlesOnce() async throws {
    let limit = CallbackLimit(width: 1)
    let callbacks = Callbacks()
    let first = hold(limit, callbacks)
    try #require(await soon { callbacks.count == 1 })
    callbacks.answer(0, with: 1)
    callbacks.answer(0, with: 2)
    #expect(try await first.value == 1)
    let second = hold(limit, callbacks)
    try #require(await soon { callbacks.count == 2 })
    #expect(limit.busy == 1)
    callbacks.answer(1, with: 3)
    #expect(try await second.value == 3)
    #expect(limit.busy == 0)
  }
}
