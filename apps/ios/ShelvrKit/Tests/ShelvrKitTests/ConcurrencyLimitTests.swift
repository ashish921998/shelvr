import Testing
@testable import ShelvrKit

private actor Gauge {
  private(set) var running = 0
  private(set) var peak = 0
  func enter() { running += 1; peak = max(peak, running) }
  func leave() { running -= 1 }
}

private actor Arrivals {
  private(set) var order: [Int] = []
  func append(_ index: Int) { order.append(index) }
}

@Test func aLimitNeverRunsMoreThanItsWidth() async throws {
  let limit = ConcurrencyLimit(width: 2)
  let gauge = Gauge()
  try await withThrowingTaskGroup(of: Void.self) { group in
    for _ in 0..<12 {
      group.addTask {
        let ticket = try await limit.acquire()
        await gauge.enter()
        try await Task.sleep(for: .milliseconds(5))
        await gauge.leave()
        limit.release(ticket)
      }
    }
    try await group.waitForAll()
  }
  #expect(await gauge.peak <= 2)
  #expect(limit.active == 0)
  #expect(limit.waiting == 0)
}

@Test func waitersAreAdmittedInTheOrderTheyArrived() async throws {
  let limit = ConcurrencyLimit(width: 1)
  let first = try await limit.acquire()
  let arrivals = Arrivals()
  var waiters: [Task<Void, any Error>] = []
  for index in 0..<5 {
    waiters.append(Task {
      let ticket = try await limit.acquire()
      await arrivals.append(index)
      limit.release(ticket)
    })
    try #require(await soon { limit.waiting > index })
  }
  limit.release(first)
  for waiter in waiters { try await waiter.value }
  #expect(await arrivals.order == [0, 1, 2, 3, 4])
}

@Test func aCancelledWaiterLeavesTheQueueWithoutATicket() async throws {
  let limit = ConcurrencyLimit(width: 1)
  let held = try await limit.acquire()
  let cancelled = Task { try await limit.acquire() }
  try #require(await soon { limit.waiting >= 1 })
  let next = Task { try await limit.acquire() }
  try #require(await soon { limit.waiting >= 2 })
  cancelled.cancel()
  await #expect(throws: CancellationError.self) { try await cancelled.value }
  #expect(limit.waiting == 1)
  #expect(limit.active == 1)
  #expect(limit.release(held))
  let ticket = try await next.value
  #expect(limit.active == 1)
  #expect(limit.release(ticket))
  #expect(limit.active == 0)
}

@Test func anAlreadyCancelledTaskTakesNoTicket() async {
  let limit = ConcurrencyLimit(width: 1)
  let task = Task {
    while !Task.isCancelled { await Task.yield() }
    return try await limit.acquire()
  }
  task.cancel()
  await #expect(throws: CancellationError.self) { try await task.value }
  #expect(limit.active == 0)
  #expect(limit.waiting == 0)
}

@Test func aTicketIsReleasedOnlyOnce() async throws {
  let limit = ConcurrencyLimit(width: 1)
  let ticket = try await limit.acquire()
  #expect(limit.release(ticket))
  #expect(!limit.release(ticket))
  #expect(limit.active == 0)
  let again = try await limit.acquire()
  #expect(limit.active == 1)
  #expect(limit.release(again))
}
