import Combine
import Foundation
import Synchronization
import Testing

@testable import ConvexMobile
@testable import ShelvrKit
@testable import UniFFI

final class EarlyFirstValueFFI: UniFFI.MobileConvexClientProtocol, @unchecked Sendable {
  final class Handle: SubscriptionHandle, @unchecked Sendable {
    let onCancel: () -> Void
    init(onCancel: @escaping () -> Void) {
      self.onCancel = onCancel
      super.init(noPointer: NoPointer())
    }
    required init(unsafeFromRawPointer pointer: UnsafeMutableRawPointer) { fatalError("not used") }
    override func cancel() { onCancel() }
  }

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

  func action(name: String, args: [String: String]) async throws -> String { "null" }
  func mutation(name: String, args: [String: String]) async throws -> String { "null" }
  func query(name: String, args: [String: String]) async throws -> String { "null" }
  func setAuth(token: String?) async throws {}
  func setAuthCallback(provider: (any AuthTokenProvider)?) async throws {}
  func reconnect() async throws -> String? { nil }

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
    return Handle { self.cancels.withLock { $0 += 1 } }
  }
}

@Suite(.timeLimit(.minutes(1)))
struct ResubscribingTests {
  func client(_ ffi: EarlyFirstValueFFI) -> ConvexClient { ConvexClient(ffiClient: ffi) }

  func live(_ client: ConvexClient) -> AnyPublisher<Int, any Error> {
    resubscribing(firstValueWithin: .seconds(1), on: DispatchQueue.global()) {
      client.subscribe(to: "items:listItemsPage", yielding: Int.self)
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
          ) { client.subscribe(to: "items:listItemsPage", yielding: Int.self) }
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
