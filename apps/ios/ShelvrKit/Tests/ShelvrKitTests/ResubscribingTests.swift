import Combine
import Foundation
import Synchronization
import Testing
import UniFFI

@testable import ConvexMobile
@testable import ShelvrKit

final class EarlyFirstValueFFI: FakeFFI {
  let subscribes = Mutex(0)
  let cancels = Mutex(0)
  let failing: Bool
  let firstEarly: Bool
  let gap: Duration

  init(failing: Bool = false, firstEarly: Bool = true, gap: Duration = .milliseconds(20)) {
    self.failing = failing
    self.firstEarly = firstEarly
    self.gap = gap
  }

  func subscribe(name: String, args: [String: String], subscriber: any UniFFI.QuerySubscriber)
    async throws -> UniFFI.SubscriptionHandle
  {
    let attempt = subscribes.withLock { $0 += 1; return $0 }
    if failing {
      subscriber.onError(message: "boom", value: nil)
    } else if firstEarly, attempt == 1 {
      subscriber.onUpdate(value: "1")
    } else {
      nonisolated(unsafe) let subscriber = subscriber
      _ = Task { [gap] in
        try await Task.sleep(for: .milliseconds(20))
        subscriber.onUpdate(value: "2")
        try await Task.sleep(for: gap)
        subscriber.onUpdate(value: "3")
      }
    }
    return FakeSubscription { self.cancels.withLock { $0 += 1 } }
  }
}

@Suite(.timeLimit(.minutes(1)))
struct ResubscribingTests {
  func client(_ ffi: EarlyFirstValueFFI) -> ConvexClient { ConvexClient(ffiClient: ffi) }

  func live(_ client: ConvexClient) -> AnyPublisher<Int, any Error> {
    resubscribing(firstValueWithin: .seconds(1), on: DispatchQueue.global()) {
      client.liveQuery("items:listItemsPage", with: nil, yielding: Int.self)
    }
  }

  @Test func aFirstResultLostBeforeListeningIsFetchedAgain() async throws {
    let ffi = EarlyFirstValueFFI()
    var values = live(client(ffi)).values.makeAsyncIterator()
    #expect(try await values.next() == 2)
    #expect(try await values.next() == 3)
    #expect(ffi.subscribes.withLock { $0 } == 2)
    #expect(ffi.cancels.withLock { $0 } == 1)
  }

  @Test func theFirstValueDeadlineIsNeverLostWhenManyAttemptsExpireTogether() async throws {
    let delivered = await withTaskGroup(of: Bool.self) { group in
      for _ in 0..<400 {
        group.addTask {
          let ffi = EarlyFirstValueFFI()
          let client = ConvexClient(ffiClient: ffi)
          nonisolated(unsafe) let publisher = resubscribing(
            firstValueWithin: .milliseconds(100), on: DispatchQueue.global()
          ) { client.liveQuery("items:listItemsPage", with: nil, yielding: Int.self) }
          return await withTaskGroup(of: Bool.self) { race in
            race.addTask {
              var values = publisher.values.makeAsyncIterator()
              return (try? await values.next()) == 2
            }
            race.addTask {
              try? await Task.sleep(for: .seconds(10))
              return false
            }
            let first = await race.next() ?? false
            race.cancelAll()
            return first
          }
        }
      }
      return await group.reduce(0) { $0 + ($1 ? 1 : 0) }
    }
    #expect(delivered == 400)
  }

  @Test func aSubscriptionThatHasDeliveredStaysOpenWhenItGoesQuiet() async throws {
    let ffi = EarlyFirstValueFFI(firstEarly: false, gap: .milliseconds(1500))
    var values = live(client(ffi)).values.makeAsyncIterator()
    #expect(try await values.next() == 2)
    #expect(try await values.next() == 3)
    #expect(ffi.subscribes.withLock { $0 } == 1)
    #expect(ffi.cancels.withLock { $0 } == 0)
  }

  @Test func aServerErrorFailsWithoutResubscribing() async throws {
    let ffi = EarlyFirstValueFFI(failing: true)
    await #expect(throws: ClientError.self) {
      for try await _ in live(client(ffi)).values {}
    }
    #expect(ffi.subscribes.withLock { $0 } == 1)
  }
}

final class SlowHandleFFI: FakeFFI {
  let cancels = Mutex(0)

  func subscribe(name: String, args: [String: String], subscriber: any UniFFI.QuerySubscriber)
    async throws -> UniFFI.SubscriptionHandle
  {
    try await Task.sleep(for: .milliseconds(50))
    return FakeSubscription { self.cancels.withLock { $0 += 1 } }
  }
}

final class TrackedSubscription: SubscriptionHandle {
  let owner: InstantHandleFFI
  let cancelled = Mutex(false)

  init(owner: InstantHandleFFI) {
    self.owner = owner
    super.init(noPointer: NoPointer())
  }

  required init(unsafeFromRawPointer pointer: UnsafeMutableRawPointer) { fatalError("not used") }

  override func cancel() { cancelled.withLock { $0 = true } }

  deinit { if !cancelled.withLock({ $0 }) { owner.freedEarly.withLock { $0 += 1 } } }
}

final class InstantHandleFFI: FakeFFI, Sendable {
  let freedEarly = Mutex(0)

  func subscribe(name: String, args: [String: String], subscriber: any UniFFI.QuerySubscriber)
    async throws -> UniFFI.SubscriptionHandle
  { TrackedSubscription(owner: self) }
}

final class FailingLaterFFI: FakeFFI {
  let cancels = Mutex(0)

  func subscribe(name: String, args: [String: String], subscriber: any UniFFI.QuerySubscriber)
    async throws -> UniFFI.SubscriptionHandle
  {
    nonisolated(unsafe) let subscriber = subscriber
    _ = Task {
      try await Task.sleep(for: .milliseconds(50))
      subscriber.onError(message: "boom", value: nil)
    }
    return FakeSubscription { self.cancels.withLock { $0 += 1 } }
  }
}

@Suite(.timeLimit(.minutes(1)))
struct ConvexSubscriptionTests {
  @Test func queriesReachTheClientsTransport() {
    let session = AuthSession(transport: FakeTransport([]), vault: MemoryVault())
    let withAuth = ConvexClientWithAuth(ffiClient: OfflineFFI(), authProvider: SessionAuthProvider(session: session))
    #expect(ConvexClient(ffiClient: OfflineFFI()).ffi != nil)
    #expect(withAuth.ffi != nil)
  }

  @Test func aHandleThatArrivesAsTheQueryIsSubscribedSurvivesUntilCancel() async {
    let ffi = InstantHandleFFI()
    await withTaskGroup(of: Void.self) { lanes in
      for _ in 0..<8 {
        lanes.addTask {
          let client = ConvexClient(ffiClient: ffi)
          for _ in 0..<5000 {
            let reading = client.liveQuery("items:listItemsPage", with: nil, yielding: Int.self)
              .sink { _ in } receiveValue: { _ in }
            try? await Task.sleep(for: .microseconds(50))
            reading.cancel()
          }
        }
      }
    }
    try? await Task.sleep(for: .milliseconds(100))
    #expect(ffi.freedEarly.withLock { $0 } == 0)
  }

  @Test func aQueryCancelledBeforeItsHandleArrivesStillCancelsIt() async throws {
    let ffi = SlowHandleFFI()
    let reading = ConvexClient(ffiClient: ffi).liveQuery("items:listItemsPage", with: nil, yielding: Int.self)
      .sink { _ in } receiveValue: { _ in }
    reading.cancel()
    let deadline = ContinuousClock.now + .seconds(10)
    while ffi.cancels.withLock({ $0 }) == 0, ContinuousClock.now < deadline {
      try await Task.sleep(for: .milliseconds(10))
    }
    try await Task.sleep(for: .milliseconds(50))
    #expect(ffi.cancels.withLock { $0 } == 1)
  }

  @Test func aQueryThatFailsCancelsItsSubscription() async {
    let ffi = FailingLaterFFI()
    let values = ConvexClient(ffiClient: ffi).liveQuery("items:listItemsPage", with: nil, yielding: Int.self).values
    await #expect(throws: ClientError.self) { for try await _ in values {} }
    #expect(ffi.cancels.withLock { $0 } == 1)
  }
}
