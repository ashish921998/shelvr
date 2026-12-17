import Foundation
import Synchronization
import Testing

@testable import ShelvrKit

struct AuthSessionTests {
  let clock = Clock()
  let vault = MemoryVault()

  func session(_ transport: FakeTransport) -> AuthSession {
    AuthSession(transport: transport, vault: vault, now: { [clock] in clock.now })
  }

  @Test func signInStoresTokensAndServesThemWithoutRefreshing() async throws {
    let transport = FakeTransport([.respond(SignInResponse(tokens: tokens("a")))])
    let auth = session(transport)
    try await auth.signIn(.anonymous)
    #expect(vault.tokens == tokens("a"))
    #expect(try await auth.validToken() == tokens("a").token)
    #expect(transport.requests == [SignInRequest(provider: "anonymous")])
  }

  @Test func refreshesOnceTheTokenNearsTheEndOfItsLifetime() async throws {
    let transport = FakeTransport([
      .respond(SignInResponse(tokens: tokens("a"))),
      .respond(SignInResponse(tokens: tokens("b"))),
    ])
    let auth = session(transport)
    try await auth.signIn(.anonymous)
    clock.advance(3600 - 299)
    #expect(try await auth.validToken() == tokens("b").token)
    #expect(transport.requests.last == SignInRequest(refreshToken: "refresh-a"))
    #expect(vault.tokens == tokens("b"))
  }

  @Test func storedTokensAreRefreshedBeforeFirstUse() async throws {
    vault.write(tokens("a"))
    let transport = FakeTransport([.respond(SignInResponse(tokens: tokens("b")))])
    let auth = session(transport)
    await auth.restore()
    #expect(try await auth.validToken() == tokens("b").token)
  }

  @Test func aSlowLaunchRefreshServesTheStoredTokenAndFinishesInTheBackground() async throws {
    vault.write(tokens("a"))
    let gate = Gate()
    let transport = FakeTransport([.held(SignInResponse(tokens: tokens("b")), until: gate)])
    let auth = AuthSession(transport: transport, vault: vault, now: { [clock] in clock.now },
      launchRefreshWait: .milliseconds(50))
    await auth.restore()
    #expect(try await auth.validToken() == tokens("a").token)
    #expect(try await auth.validToken() == tokens("a").token)
    #expect(transport.requests.count == 1)
    gate.open()
    try await eventually { vault.tokens == tokens("b") }
    #expect(try await auth.validToken() == tokens("b").token)
    #expect(transport.requests.count == 1)
  }

  @Test func aRefreshRefusedAfterTheLaunchWaitStillSignsOut() async throws {
    vault.write(tokens("a"))
    let gate = Gate()
    let transport = FakeTransport([.held(SignInResponse(tokens: nil), until: gate)])
    let auth = AuthSession(transport: transport, vault: vault, now: { [clock] in clock.now },
      launchRefreshWait: .milliseconds(50))
    await auth.restore()
    #expect(try await auth.validToken() == tokens("a").token)
    gate.open()
    try await eventually { vault.tokens == nil }
    #expect(await auth.isSignedIn == false)
    #expect(try await auth.validToken() == nil)
    var refused = false
    for await _ in auth.refusals {
      refused = true
      break
    }
    #expect(refused)
  }

  @Test func concurrentCallersShareOneRefresh() async throws {
    vault.write(tokens("a"))
    let transport = FakeTransport(
      [.respond(SignInResponse(tokens: tokens("b")))], delay: .milliseconds(50))
    let auth = session(transport)
    await auth.restore()
    async let first = auth.validToken()
    async let second = auth.validToken()
    #expect(try await [first, second] == [tokens("b").token, tokens("b").token])
    #expect(transport.requests.count == 1)
  }

  @Test func signingOutDuringARefreshKeepsEveryCallerSignedOut() async throws {
    vault.write(tokens("a"))
    let gate = Gate()
    let transport = FakeTransport([.respond(SignInResponse(tokens: tokens("b")))], gate: gate)
    let auth = session(transport)
    await auth.restore()
    async let first = try? auth.validToken()
    try await eventually { transport.requests.count == 1 }
    async let second = try? auth.validToken()
    try await Task.sleep(for: .milliseconds(10))
    try await auth.signOut()
    gate.open()
    #expect(await [first, second] == [String?.none, String?.none])
    #expect(await auth.isSignedIn == false)
    #expect(vault.tokens == nil)
    #expect(transport.requests.count == 1)
  }

  @Test func refusedRefreshSignsOut() async throws {
    vault.write(tokens("a"))
    let auth = session(FakeTransport([.respond(SignInResponse(tokens: nil))]))
    await auth.restore()
    #expect(try await auth.validToken() == nil)
    #expect(await auth.isSignedIn == false)
    #expect(vault.tokens == nil)
  }

  @Test func offlineRefreshFallsBackToTheStoredTokenAndKeepsTheSession() async throws {
    vault.write(tokens("a"))
    let auth = session(FakeTransport([.fail]))
    await auth.restore()
    #expect(try await auth.validToken() == tokens("a").token)
    #expect(vault.tokens == tokens("a"))
  }

  @Test func signOutForgetsTheSession() async throws {
    let auth = session(FakeTransport([.respond(SignInResponse(tokens: tokens("a")))]))
    try await auth.signIn(.anonymous)
    try await auth.signOut()
    #expect(vault.tokens == nil)
    #expect(try await auth.validToken() == nil)
  }

  @Test func offlineSignOutSurvivesRelaunchWhenKeychainCleanupFails() async throws {
    let marker = temporarySignOutMarker()
    defer { try? marker.clear() }
    let vault = MemoryVault(tokens("a"), canDelete: false)
    let transport = FakeTransport([], failSignOut: true)
    let auth = AuthSession(transport: transport, vault: vault, signOutMarker: marker)
    await auth.restore()
    #expect(await auth.isSignedIn)
    try await auth.signOut()
    #expect(await auth.isSignedIn == false)
    #expect(transport.signOuts == [tokens("a").token])
    #expect(marker.state == .pending)

    let relaunched = AuthSession(transport: transport, vault: vault, signOutMarker: marker)
    await relaunched.restore()
    #expect(await relaunched.isSignedIn == false)
    #expect(try await relaunched.validToken() == nil)
    #expect(transport.requests.isEmpty)
  }

  @Test func pendingSignOutIsClearedOnceTheStoredSessionIsDeleted() async throws {
    let marker = temporarySignOutMarker()
    defer { try? marker.clear() }
    try marker.record()
    let vault = MemoryVault(tokens("old"))
    let transport = FakeTransport([])
    let auth = AuthSession(transport: transport, vault: vault, signOutMarker: marker)
    await auth.restore()
    #expect(marker.state == .absent)
    #expect(vault.tokens == nil)
    #expect(await auth.isSignedIn == false)
    #expect(transport.requests.isEmpty)
  }

  @Test func explicitSignInCanPersistANewSessionAfterAnOfflineSignOut() async throws {
    let marker = temporarySignOutMarker()
    defer { try? marker.clear() }
    let vault = MemoryVault(tokens("old"), canDelete: false)
    let transport = FakeTransport([.respond(SignInResponse(tokens: tokens("new")))], failSignOut: true)
    let auth = AuthSession(transport: transport, vault: vault, signOutMarker: marker)
    await auth.restore()
    try await auth.signOut()
    #expect(marker.state == .pending)

    try await auth.signIn(.anonymous)
    #expect(marker.state == .absent)
    #expect(vault.tokens == tokens("new"))
    let relaunched = AuthSession(transport: transport, vault: vault, signOutMarker: marker)
    await relaunched.restore()
    #expect(await relaunched.isSignedIn)
  }

  @Test func inaccessibleSignOutMarkerLeavesSavedCredentialsIntact() async throws {
    let marker = temporarySignOutMarker()
    try FileManager.default.createDirectory(at: marker.url, withIntermediateDirectories: false)
    defer { try? FileManager.default.removeItem(at: marker.url) }
    let vault = MemoryVault(tokens("old"))
    let transport = FakeTransport([.respond(SignInResponse(tokens: tokens("refreshed")))])
    let auth = AuthSession(transport: transport, vault: vault, signOutMarker: marker)
    await auth.restore()
    #expect(await auth.isSignedIn == false)
    #expect(await auth.isStorageUnavailable)
    #expect(vault.tokens == tokens("old"))

    try FileManager.default.removeItem(at: marker.url)
    await auth.restore()
    #expect(try await auth.validToken() == tokens("refreshed").token)
    #expect(transport.requests == [SignInRequest(refreshToken: "refresh-old")])
  }

  @Test func aLockedKeychainIsNotASignOut() async throws {
    let vault = MemoryVault(tokens("old"))
    vault.lock(true)
    let auth = AuthSession(transport: FakeTransport([]), vault: vault)
    await auth.restore()
    #expect(await auth.isSignedIn == false)
    #expect(await auth.isStorageUnavailable)
    #expect(vault.tokens == tokens("old"))

    vault.lock(false)
    await auth.restore()
    #expect(await auth.isSignedIn)
    #expect(await auth.isStorageUnavailable == false)
  }

  @Test func anEmptyKeychainIsASignOut() async throws {
    let auth = AuthSession(transport: FakeTransport([]), vault: MemoryVault())
    await auth.restore()
    #expect(await auth.isSignedIn == false)
    #expect(await auth.isStorageUnavailable == false)
  }

  @Test func aRefusedSessionStaysSignedOutWhenItsKeychainCopyCannotBeDeleted() async throws {
    let marker = temporarySignOutMarker()
    defer { try? marker.clear() }
    let vault = MemoryVault(tokens("a"), canDelete: false)
    let transport = FakeTransport([.respond(SignInResponse(tokens: nil)), .fail])
    let auth = AuthSession(transport: transport, vault: vault, signOutMarker: marker)
    await auth.restore()
    #expect(try await auth.validToken() == nil)

    await auth.restore()
    #expect(try await auth.validToken() == nil)
    #expect(await auth.isSignedIn == false)
    let relaunched = AuthSession(transport: transport, vault: vault, signOutMarker: marker)
    await relaunched.restore()
    #expect(await relaunched.isSignedIn == false)
    #expect(transport.requests.count == 1)
  }

  @Test func theSignOutMarkerIsPendingWhileARefusedOrDeletedSessionIsDeleted() async throws {
    let marker = temporarySignOutMarker()
    defer { try? marker.clear() }
    let seen = Mutex<[SignOutMarker.State]>([])
    let onDelete: @Sendable () -> Void = { seen.withLock { $0.append(marker.state) } }
    let refused = AuthSession(
      transport: FakeTransport([.respond(SignInResponse(tokens: nil))]),
      vault: MemoryVault(tokens("a"), onDelete: onDelete), signOutMarker: marker)
    await refused.restore()
    #expect(try await refused.validToken() == nil)
    let deleted = AuthSession(
      transport: FakeTransport([]), vault: MemoryVault(tokens("b"), onDelete: onDelete),
      signOutMarker: marker)
    await deleted.forgetDeletedAccount()
    #expect(seen.withLock { $0 } == [.pending, .pending])
    #expect(marker.state == .absent)
  }

  @Test func aRefusalForAnOlderSessionKeepsTheNewerSignIn() async throws {
    let marker = temporarySignOutMarker()
    defer { try? marker.clear() }
    let vault = MemoryVault(tokens("a"))
    let gate = Gate()
    defer { gate.open() }
    let transport = FakeTransport([
      .held(SignInResponse(tokens: nil), until: gate),
      .respond(SignInResponse(tokens: tokens("b"))),
    ])
    let auth = AuthSession(
      transport: transport, vault: vault, signOutMarker: marker, now: { [clock] in clock.now })
    await auth.restore()
    let first = Task { try? await auth.validToken() }
    try await eventually { transport.requests.count == 1 }
    let second = Task { try? await auth.validToken() }
    try await Task.sleep(for: .milliseconds(10))
    try await auth.signOut()
    try await auth.signIn(.anonymous)
    gate.open()
    _ = await (first.value, second.value)
    #expect(await auth.isSignedIn)
    #expect(try await auth.validToken() == tokens("b").token)
    #expect(vault.tokens == tokens("b"))
    #expect(marker.state == .absent)
  }

  private func temporarySignOutMarker() -> SignOutMarker {
    SignOutMarker(url: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString))
  }

  @Test func signingOutClearsTheSessionBeforeTellingTheServer() async throws {
    let gate = Gate()
    let transport = FakeTransport([.respond(SignInResponse(tokens: tokens("a")))], signOutGate: gate)
    let auth = session(transport)
    try await auth.signIn(.anonymous)
    async let signedOut: Void = auth.signOut()
    try await eventually { transport.signOuts.count == 1 }
    #expect(await auth.isSignedIn == false)
    #expect(vault.tokens == nil)
    gate.open()
    try await signedOut
    #expect(transport.signOuts == [tokens("a").token])
  }

  @Test func aSignInWhileTheServerSignsOutKeepsTheNewSession() async throws {
    let gate = Gate()
    let transport = FakeTransport(
      [.respond(SignInResponse(tokens: tokens("a"))), .respond(SignInResponse(tokens: tokens("b")))],
      signOutGate: gate)
    let auth = session(transport)
    try await auth.signIn(.anonymous)
    async let signedOut: Void = auth.signOut()
    try await eventually { transport.signOuts.count == 1 }
    try await auth.signIn(.anonymous)
    gate.open()
    try await signedOut
    #expect(vault.tokens == tokens("b"))
    #expect(await auth.isSignedIn)
  }

  @Test func refusedSignInThrows() async {
    let auth = session(FakeTransport([.respond(SignInResponse(tokens: nil))]))
    await #expect(throws: AuthSessionError.signInRefused) { try await auth.signIn(.anonymous) }
  }

  @Test func startOAuthReturnsTheProviderPageAndVerifier() async throws {
    let transport = FakeTransport([
      .respond(SignInResponse(redirect: "https://accounts.example/auth", verifier: "v1"))
    ])
    let start = try await session(transport).startOAuth(
      provider: "google", redirectTo: URL(string: "shelvr-dev://auth/callback")!)
    #expect(start == OAuthStart(url: URL(string: "https://accounts.example/auth")!, verifier: "v1"))
    #expect(
      transport.requests == [
        SignInRequest(provider: "google", params: ["redirectTo": "shelvr-dev://auth/callback"])
      ])
  }

  @Test func credentialsBecomeTheBackendSignInRequests() {
    #expect(
      SignInCredential.apple(identityToken: "id", nonce: "n", name: "", authorizationCode: "c")
        .request
        == SignInRequest(
          provider: "apple-native",
          params: ["identityToken": "id", "nonce": "n", "authorizationCode": "c"]))
    #expect(
      SignInCredential.oauthCode(provider: "google", code: "c", verifier: "v").request
        == SignInRequest(provider: "google", params: ["code": "c"], verifier: "v"))
    #expect(
      SignInCredential.googleIDToken(idToken: "t", nonce: "n").request
        == SignInRequest(provider: "google-native", params: ["idToken": "t", "nonce": "n"]))
  }
}

@MainActor @Test func aLockedKeychainLeavesTheBackendOfflineNotSignedOut() async throws {
  let vault = MemoryVault(tokens("old"))
  vault.lock(true)
  let session = AuthSession(transport: FakeTransport([]), vault: vault)
  let environment = try AppEnvironment(variant: .development, convexURL: URL(string: "http://127.0.0.1:1")!)
  let backend = Backend(environment: environment, session: session, sdk: offlineClient(session))
  await backend.start()
  #expect(backend.status == .offline)
  #expect(vault.tokens != nil)
}

@MainActor @Test func aRefusalAfterTheLaunchWaitSignsTheBackendOut() async throws {
  let vault = MemoryVault(tokens("old"))
  let gate = Gate()
  let session = AuthSession(transport: FakeTransport([.held(SignInResponse(tokens: nil), until: gate)]), vault: vault,
    launchRefreshWait: .milliseconds(50))
  let environment = try AppEnvironment(variant: .development, convexURL: URL(string: "http://127.0.0.1:1")!)
  let backend = Backend(environment: environment, session: session, sdk: offlineClient(session))
  await backend.start()
  #expect(backend.status == .signedIn)
  gate.open()
  let deadline = ContinuousClock.now + .seconds(2)
  while backend.status != .signedOut, ContinuousClock.now < deadline {
    try await Task.sleep(for: .milliseconds(10))
  }
  #expect(backend.status == .signedOut)
  #expect(backend.userID == nil)
}

@MainActor private func launchingBackend(refresh: SignInResponse, until gate: Gate) throws
  -> (Backend, MemoryVault, FakeTransport)
{
  let vault = MemoryVault(tokens("old", subject: "account-1|session-1"))
  let transport = FakeTransport([.held(refresh, until: gate)])
  let session = AuthSession(transport: transport, vault: vault, launchRefreshWait: .seconds(30))
  let environment = try AppEnvironment(variant: .development, convexURL: URL(string: "http://127.0.0.1:1")!)
  return (Backend(environment: environment, session: session, sdk: offlineClient(session)), vault, transport)
}

@MainActor @Test func aRestoredAccountIsSignedInBeforeTheLaunchRefreshReturns() async throws {
  let gate = Gate()
  defer { gate.open() }
  let (backend, _, _) = try launchingBackend(
    refresh: SignInResponse(tokens: tokens("new", subject: "account-1|session-1")), until: gate)
  let start = Task { await backend.start() }
  try await eventually { backend.status == .signedIn && backend.userID == "account-1" }
  let generation = backend.sessionGeneration
  gate.open()
  await start.value
  #expect(backend.status == .signedIn)
  #expect(backend.userID == "account-1")
  #expect(backend.sessionGeneration == generation)
}

@MainActor @Test func aRefusedLaunchRefreshSignsOutTheRestoredAccount() async throws {
  let gate = Gate()
  defer { gate.open() }
  let (backend, _, _) = try launchingBackend(refresh: SignInResponse(tokens: nil), until: gate)
  let start = Task { await backend.start() }
  try await eventually { backend.status == .signedIn && backend.userID == "account-1" }
  gate.open()
  await start.value
  try await eventually { backend.status == .signedOut }
  #expect(backend.userID == nil)
}

@MainActor @Test func signingOutDuringTheLaunchLoginSignsOutOnceTheLoginFinishes() async throws {
  let gate = Gate()
  defer { gate.open() }
  let (backend, vault, transport) = try launchingBackend(
    refresh: SignInResponse(tokens: tokens("new", subject: "account-1|session-1")), until: gate)
  let start = Task { await backend.start() }
  try await eventually { backend.userID == "account-1" && transport.requests.count == 1 }
  let signOut = Task { try await backend.signOut() }
  try await eventually { vault.tokens == nil }
  try await Task.sleep(for: .milliseconds(50))
  #expect(backend.status != .signedOut)
  gate.open()
  await start.value
  try await signOut.value
  #expect(backend.status == .signedOut)
  #expect(backend.userID == nil)
  #expect(vault.tokens == nil)
}
