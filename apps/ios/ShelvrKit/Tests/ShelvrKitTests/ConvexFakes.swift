import Foundation
import Testing
import UniFFI

@testable import ConvexMobile
@testable import ShelvrKit

protocol FakeFFI: MobileConvexClientProtocol {}

extension FakeFFI {
  func action(name: String, args: [String: String]) async throws -> String { try unexpectedCall(name) }
  func mutation(name: String, args: [String: String]) async throws -> String { try unexpectedCall(name) }
  func query(name: String, args: [String: String]) async throws -> String { try unexpectedCall(name) }
  func subscribe(name: String, args: [String: String], subscriber: any QuerySubscriber) async throws
    -> SubscriptionHandle
  { try unexpectedCall(name) }
  func setAuth(token: String?) async throws {}
  func setAuthCallback(provider: (any AuthTokenProvider)?) async throws {}
}

struct UnexpectedCall: Error {}

func unexpectedCall(_ name: String) throws -> Never {
  Issue.record("unexpected Convex call \(name)")
  throw UnexpectedCall()
}

final class FakeSubscription: SubscriptionHandle {
  private let onCancel: () -> Void

  init(onCancel: @escaping () -> Void = {}) {
    self.onCancel = onCancel
    super.init(noPointer: NoPointer())
  }

  required init(unsafeFromRawPointer pointer: UnsafeMutableRawPointer) { fatalError("not used") }

  override func cancel() { onCancel() }
}

final class OfflineFFI: FakeFFI {
  func subscribe(name: String, args: [String: String], subscriber: any QuerySubscriber) async throws
    -> SubscriptionHandle
  { FakeSubscription() }
}

final class LiveRowsFFI: FakeFFI {
  let delay: Duration
  let rows: [String]

  init(after delay: Duration = .milliseconds(100), _ rows: String...) {
    self.delay = delay
    self.rows = rows
  }

  func subscribe(name: String, args: [String: String], subscriber: any QuerySubscriber) async throws
    -> SubscriptionHandle
  {
    nonisolated(unsafe) let subscriber = subscriber
    _ = Task { [delay, rows] in
      for row in rows {
        try await Task.sleep(for: delay)
        subscriber.onUpdate(value: row)
      }
    }
    return FakeSubscription()
  }
}

@MainActor func offlineBackend(
  _ session: AuthSession = AuthSession(transport: FakeTransport([]), vault: MemoryVault()),
  convexURL: String = "http://127.0.0.1:1", cache: QueryCache? = nil, ffi: any MobileConvexClientProtocol = OfflineFFI()
) throws -> Backend {
  let environment = try AppEnvironment(variant: .development, convexURL: URL(string: convexURL)!)
  let sdk = ConvexClientWithAuth(ffiClient: ffi, authProvider: SessionAuthProvider(session: session))
  guard let cache else { return Backend(environment: environment, session: session, sdk: sdk) }
  return Backend(environment: environment, session: session, sdk: sdk, cache: cache)
}
