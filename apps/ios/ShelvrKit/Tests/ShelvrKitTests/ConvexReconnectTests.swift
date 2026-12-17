import Foundation
import Testing
import UniFFI

@testable import ConvexMobile
@testable import ShelvrKit

final class ReconnectingFFI: FakeFFI {
  private let lock = NSLock()
  private var provider: (any AuthTokenProvider)?

  func setAuthCallback(provider: (any AuthTokenProvider)?) async throws {
    lock.withLock { self.provider = provider }
    _ = try await provider?.fetchToken(forceRefresh: false)
  }

  func reconnect() async throws -> String? {
    let provider = lock.withLock { self.provider }
    return try await provider?.fetchToken(forceRefresh: true)
  }
}

final class FlakyActionFFI: FakeFFI {
  private let lock = NSLock()
  private var failures: [ClientError]
  private(set) var calls = 0

  init(failing failures: [ClientError]) { self.failures = failures }

  func action(name: String, args: [String: String]) async throws -> String {
    let failure: ClientError? = lock.withLock {
      calls += 1
      return failures.isEmpty ? nil : failures.removeFirst()
    }
    if let failure { throw failure }
    return #""Lisbon""#
  }
}

@Test(arguments: [
  ([], 1),
  ([ClientError.ServerError(msg: "Connection lost while action was in flight")], 2),
  ([ClientError.ServerError(msg: "Authentication changed before the request completed")], 2),
])
func aSearchCutOffByTheConnectionIsSentOnceMore(failures: [ClientError], calls: Int) async throws {
  let ffi = FlakyActionFFI(failing: failures)
  let found: String = try await ConvexClient(ffiClient: ffi).readOnlyAction("trips:searchTripCities", with: ["query": "Lis"])
  #expect(found == "Lisbon")
  #expect(ffi.calls == calls)
}

@Test(arguments: [
  ([ClientError.ServerError(msg: "Connection lost while action was in flight"), ClientError.ServerError(msg: "Connection lost while action was in flight")], 2),
  ([ClientError.ServerError(msg: "network")], 1),
  ([ClientError.ConvexError(data: #"{"kind":"RateLimited"}"#)], 1),
])
func aSearchStopsAfterOneRetryOrAnotherError(failures: [ClientError], calls: Int) async throws {
  let ffi = FlakyActionFFI(failing: failures)
  await #expect(throws: ClientError.self) {
    let _: String = try await ConvexClient(ffiClient: ffi).readOnlyAction("trips:searchTripCities", with: ["query": "Lis"])
  }
  #expect(ffi.calls == calls)
}

struct ConvexReconnectTests {
  let clock = Clock()

  func connected(_ transport: FakeTransport) async throws -> ReconnectingFFI {
    let auth = AuthSession(transport: transport, vault: MemoryVault(), now: { [clock] in clock.now })
    try await auth.signIn(.anonymous)
    let ffi = ReconnectingFFI()
    let client = ConvexClientWithAuth(ffiClient: ffi, authProvider: SessionAuthProvider(session: auth))
    guard case .success = await client.login() else { throw AuthSessionError.notSignedIn }
    return ffi
  }

  @Test func reconnectsKeepAFreshTokenWithoutAskingTheBackend() async throws {
    let transport = FakeTransport([.respond(SignInResponse(tokens: tokens("a")))], delay: .seconds(1))
    let ffi = try await connected(transport)
    clock.advance(120)
    for _ in 0..<4 {
      let started = ContinuousClock.now
      #expect(try await ffi.reconnect() == tokens("a").token)
      #expect(ContinuousClock.now - started < .milliseconds(200))
      clock.advance(25)
    }
    #expect(transport.requests == [SignInRequest(provider: "anonymous")])
  }

  @Test func twoQuickReconnectsWithTheSameOldTokenRefreshIt() async throws {
    let transport = FakeTransport([
      .respond(SignInResponse(tokens: tokens("a"))),
      .respond(SignInResponse(tokens: tokens("b"))),
    ])
    let ffi = try await connected(transport)
    clock.advance(120)
    #expect(try await ffi.reconnect() == tokens("a").token)
    clock.advance(1)
    #expect(try await ffi.reconnect() == tokens("b").token)
    #expect(transport.requests.last == SignInRequest(refreshToken: "refresh-a"))
  }

  @Test func aFlappingConnectionRefreshesAtMostOncePerMinute() async throws {
    let transport = FakeTransport([
      .respond(SignInResponse(tokens: tokens("a"))),
      .respond(SignInResponse(tokens: tokens("b"))),
      .respond(SignInResponse(tokens: tokens("c"))),
    ])
    let ffi = try await connected(transport)
    clock.advance(120)
    for _ in 0..<60 {
      _ = try await ffi.reconnect()
      clock.advance(1)
    }
    #expect(transport.requests.count == 2)
    clock.advance(60)
    _ = try await ffi.reconnect()
    clock.advance(1)
    #expect(try await ffi.reconnect() == tokens("c").token)
    #expect(transport.requests.count == 3)
  }

  @Test func aClockSetBackDoesNotKeepARefusedToken() async throws {
    let transport = FakeTransport([
      .respond(SignInResponse(tokens: tokens("a"))),
      .respond(SignInResponse(tokens: tokens("b"))),
    ])
    let ffi = try await connected(transport)
    clock.advance(-3600)
    #expect(try await ffi.reconnect() == tokens("a").token)
    clock.advance(1)
    #expect(try await ffi.reconnect() == tokens("b").token)
  }
}
