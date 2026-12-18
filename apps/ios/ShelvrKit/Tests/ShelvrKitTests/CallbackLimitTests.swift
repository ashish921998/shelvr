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

func soon(within limit: Duration = .seconds(5), _ condition: () -> Bool) async -> Bool {
  let deadline = ContinuousClock.now + limit
  while !condition() {
    guard ContinuousClock.now < deadline else { return false }
    await Task.yield()
  }
  return true
}


@Test func anAnswerInTimeIsReturnedAndFreesItsSlot() async throws {
  let limit = CallbackLimit(width: 1, abandonLimit: 2)
  let first = try await limit.run(timeout: .seconds(30)) { finish in finish(.success(7)) }
  let second = try await limit.run(timeout: .seconds(30)) { finish in finish(.success(8)) }
  #expect(first == 7)
  #expect(second == 8)
  #expect(limit.running == 0)
  #expect(limit.abandoned == 0)
}

@Test func aSlotStaysTakenUntilItsCallbackAnswers() async throws {
  let limit = CallbackLimit(width: 1, abandonLimit: 2)
  let callbacks = Callbacks()
  let first = Task { try await limit.run(timeout: .seconds(30)) { finish in callbacks.keep(finish) } }
  try #require(await soon { callbacks.count >= 1 })
  let second = Task { try await limit.run(timeout: .seconds(30)) { finish in callbacks.keep(finish) } }
  try #require(await soon { limit.waiting >= 1 })
  #expect(callbacks.count == 1)
  #expect(limit.running == 1)
  callbacks.answer(0, with: 1)
  #expect(try await first.value == 1)
  try #require(await soon { callbacks.count >= 2 })
  callbacks.answer(1, with: 2)
  #expect(try await second.value == 2)
  #expect(limit.running == 0)
}

@Test func aCallbackThatNeverAnswersTimesOutAndFreesItsSlot() async throws {
  let limit = CallbackLimit(width: 1, abandonLimit: 2)
  let callbacks = Callbacks()
  await #expect(throws: CallbackTimedOut.self) {
    try await limit.run(timeout: .milliseconds(30)) { finish in callbacks.keep(finish) }
  }
  #expect(limit.running == 1)
  #expect(limit.abandoned == 1)
  let next = try await limit.run(timeout: .seconds(30)) { finish in finish(.success(5)) }
  #expect(next == 5)
}

@Test func aLateAnswerIsDroppedAndSettlesTheCounts() async throws {
  let limit = CallbackLimit(width: 1, abandonLimit: 2)
  let callbacks = Callbacks()
  await #expect(throws: CallbackTimedOut.self) {
    try await limit.run(timeout: .milliseconds(30)) { finish in callbacks.keep(finish) }
  }
  callbacks.answer(0, with: 9)
  #expect(limit.running == 0)
  #expect(limit.abandoned == 0)
  #expect(!limit.isClosed)
}

@Test func theLimitClosesWhileAbandonedCallbacksStayUnanswered() async throws {
  let limit = CallbackLimit(width: 2, abandonLimit: 2)
  let callbacks = Callbacks()
  for _ in 0..<2 {
    await #expect(throws: CallbackTimedOut.self) {
      try await limit.run(timeout: .milliseconds(30)) { finish in callbacks.keep(finish) }
    }
  }
  #expect(limit.isClosed)
  var started = false
  await #expect(throws: CallbackLimitClosed.self) {
    try await limit.run(timeout: .seconds(30)) { finish in
      started = true
      finish(.success(0))
    }
  }
  #expect(!started)
  callbacks.answer(0, with: 0)
  #expect(!limit.isClosed)
  #expect(try await limit.run(timeout: .seconds(30)) { finish in finish(.success(3)) } == 3)
}

@Test func waitersQueuedWhenTheLimitClosesFailFast() async throws {
  let limit = CallbackLimit(width: 1, abandonLimit: 1)
  let callbacks = Callbacks()
  let first = Task { try await limit.run(timeout: .milliseconds(200)) { finish in callbacks.keep(finish) } }
  try #require(await soon { callbacks.count >= 1 })
  let queued = Task { try await limit.run(timeout: .seconds(30)) { finish in callbacks.keep(finish) } }
  try #require(await soon { limit.waiting >= 1 })
  await #expect(throws: CallbackTimedOut.self) { try await first.value }
  await #expect(throws: CallbackLimitClosed.self) { try await queued.value }
  #expect(callbacks.count == 1)
  #expect(limit.waiting == 0)
}

@Test func aCallerCancelledWhileRunningIsReleasedAndItsLateAnswerSettles() async throws {
  let limit = CallbackLimit(width: 1, abandonLimit: 2)
  let callbacks = Callbacks()
  let caller = Task { try await limit.run(timeout: .seconds(30)) { finish in callbacks.keep(finish) } }
  try #require(await soon { callbacks.count >= 1 })
  caller.cancel()
  await #expect(throws: CancellationError.self) { try await caller.value }
  #expect(limit.abandoned == 1)
  #expect(limit.running == 1)
  callbacks.answer(0, with: 4)
  #expect(limit.abandoned == 0)
  #expect(limit.running == 0)
}

@Test func aCallerCancelledWhileQueuedNeverStarts() async throws {
  let limit = CallbackLimit(width: 1, abandonLimit: 2)
  let callbacks = Callbacks()
  let first = Task { try await limit.run(timeout: .seconds(30)) { finish in callbacks.keep(finish) } }
  try #require(await soon { callbacks.count >= 1 })
  let queued = Task { try await limit.run(timeout: .seconds(30)) { finish in callbacks.keep(finish) } }
  try #require(await soon { limit.waiting >= 1 })
  queued.cancel()
  await #expect(throws: CancellationError.self) { try await queued.value }
  callbacks.answer(0, with: 6)
  #expect(try await first.value == 6)
  #expect(callbacks.count == 1)
  #expect(limit.running == 0)
  #expect(limit.abandoned == 0)
}

@Test func anAlreadyCancelledCallerNeverStarts() async {
  let limit = CallbackLimit(width: 1, abandonLimit: 2)
  let callbacks = Callbacks()
  let caller = Task {
    while !Task.isCancelled { await Task.yield() }
    return try await limit.run(timeout: .seconds(30)) { finish in callbacks.keep(finish) }
  }
  caller.cancel()
  await #expect(throws: CancellationError.self) { try await caller.value }
  #expect(callbacks.count == 0)
  #expect(limit.running == 0)
  #expect(limit.waiting == 0)
}

@Test func anAnswerGivenTwiceSettlesOnce() async throws {
  let limit = CallbackLimit(width: 1, abandonLimit: 1)
  let callbacks = Callbacks()
  let caller = Task { try await limit.run(timeout: .seconds(30)) { finish in callbacks.keep(finish) } }
  try #require(await soon { callbacks.count >= 1 })
  callbacks.answer(0, with: 1)
  callbacks.answer(0, with: 2)
  #expect(try await caller.value == 1)
  #expect(limit.running == 0)
  #expect(limit.abandoned == 0)
}

@Test func aTimedOutCallerFindsTheLimitClosedAndALateAnswerGivenTwiceReopensIt() async throws {
  let limit = CallbackLimit(width: 1, abandonLimit: 1)
  let callbacks = Callbacks()
  let caller = Task { try await limit.run(timeout: .milliseconds(50)) { finish in callbacks.keep(finish) } }
  await #expect(throws: CallbackTimedOut.self) { try await caller.value }
  #expect(limit.isClosed)
  callbacks.answer(0, with: 1)
  callbacks.answer(0, with: 1)
  #expect(limit.running == 0)
  #expect(limit.abandoned == 0)
  #expect(!limit.isClosed)
}
