import Foundation
import Synchronization
import ShelvrInbox

public enum SignInCredential: Sendable, Equatable {
  case apple(identityToken: String, nonce: String, name: String?, authorizationCode: String?)
  case oauthCode(provider: String, code: String, verifier: String)
  case googleIDToken(idToken: String, nonce: String)
  case anonymous

  var request: SignInRequest {
    switch self {
    case let .apple(identityToken, nonce, name, authorizationCode):
      var params = ["identityToken": identityToken, "nonce": nonce]
      params["name"] = name.flatMap { $0.isEmpty ? nil : $0 }
      params["authorizationCode"] = authorizationCode
      return SignInRequest(provider: "apple-native", params: params)
    case let .oauthCode(provider, code, verifier):
      return SignInRequest(provider: provider, params: ["code": code], verifier: verifier)
    case let .googleIDToken(idToken, nonce):
      return SignInRequest(provider: "google-native", params: ["idToken": idToken, "nonce": nonce])
    case .anonymous:
      return SignInRequest(provider: "anonymous")
    }
  }
}

public struct OAuthStart: Sendable, Equatable {
  public let url: URL
  public let verifier: String
}

public enum AuthSessionError: Error, Equatable {
  case notSignedIn
  case signInRefused
  case missingRedirect
  case sessionStorageUnavailable
}

actor AuthSession {
  private let transport: any AuthTransport
  private let vault: any TokenVault
  private let signOutMarker: SignOutMarker?
  private let now: @Sendable () -> Date
  private let launchRefreshWait: Duration
  private var held: (tokens: AuthTokens, receivedAt: Date?)?
  private var refresh: Task<AuthTokens?, Error>?
  private var refreshRun = 0
  private var lastReconnect: (token: String, at: Date)?
  private var storageUnavailable = false
  nonisolated let refusals: AsyncStream<Void>
  private let refused: AsyncStream<Void>.Continuation
  private static let refreshMargin: TimeInterval = 300
  private static let reconnectWindow: TimeInterval = 20
  private static let freshTokenAge: TimeInterval = 60

  init(
    transport: any AuthTransport,
    vault: any TokenVault,
    signOutMarker: SignOutMarker? = nil,
    now: @escaping @Sendable () -> Date = Date.init,
    launchRefreshWait: Duration = .seconds(2)
  ) {
    self.transport = transport
    self.vault = vault
    self.signOutMarker = signOutMarker
    self.now = now
    self.launchRefreshWait = launchRefreshWait
    (refusals, refused) = AsyncStream.makeStream(of: Void.self, bufferingPolicy: .bufferingNewest(1))
  }

  var subject: String? { tokens.flatMap { JWT.claims(of: $0.token)?.sub } }

  var cachedAccountID: String? {
    tokens.flatMap { JWT.claims(of: $0.token)?.sub }?.split(separator: "|", maxSplits: 1).first.map(String.init)
  }

  private var tokens: AuthTokens? { held?.tokens }
  var isSignedIn: Bool { held != nil }
  var isStorageUnavailable: Bool { held == nil && storageUnavailable }

  func signIn(_ credential: SignInCredential, beforeStoring: @Sendable (AuthTokens) -> Void = { _ in }) async throws {
    let response = try await transport.signIn(credential.request)
    guard let fresh = response.tokens else { throw AuthSessionError.signInRefused }
    beforeStoring(fresh)
    guard signOutMarker?.state != .inaccessible, vault.write(fresh) else {
      throw AuthSessionError.sessionStorageUnavailable
    }
    try signOutMarker?.clear()
    setTokens(fresh)
  }

  func startOAuth(provider: String, redirectTo: URL) async throws -> OAuthStart {
    let response = try await transport.signIn(
      SignInRequest(provider: provider, params: ["redirectTo": redirectTo.absoluteString]))
    guard
      let redirect = response.redirect.flatMap(URL.init(string:)),
      let verifier = response.verifier
    else { throw AuthSessionError.missingRedirect }
    return OAuthStart(url: redirect, verifier: verifier)
  }

  func restore() {
    switch signOutMarker?.state ?? .absent {
    case .pending:
      forgetSession()
    case .inaccessible:
      storageUnavailable = held == nil
    case .absent:
      guard held == nil else { return }
      do {
        held = try vault.checkedRead().map { ($0, nil) }
        storageUnavailable = false
      } catch {
        storageUnavailable = true
      }
    }
  }

  func validToken(reconnecting: Bool = false) async throws -> String? {
    guard let current = held else { return nil }
    let refresh = reconnecting && wasRefused(current.tokens.token)
    let token = try await token(current, refresh: refresh)
    if reconnecting { lastReconnect = token.map { ($0, now()) } }
    return token
  }

  private func wasRefused(_ token: String) -> Bool {
    guard let last = lastReconnect, last.token == token, now().timeIntervalSince(last.at) < Self.reconnectWindow else {
      return false
    }
    guard let receivedAt = held?.receivedAt else { return true }
    let age = now().timeIntervalSince(receivedAt)
    return age > Self.freshTokenAge || age < 0
  }

  private func token(_ current: (tokens: AuthTokens, receivedAt: Date?), refresh: Bool) async throws
    -> String?
  {
    if !refresh, let receivedAt = current.receivedAt, let lifetime = current.tokens.lifetime,
      receivedAt.addingTimeInterval(lifetime).timeIntervalSince(now()) > Self.refreshMargin
    {
      return current.tokens.token
    }
    do {
      guard !refresh, current.receivedAt == nil, let task = startRefresh() else { return try await refreshed()?.token }
      switch try await Self.value(of: task, within: launchRefreshWait) {
      case let .some(fresh): return fresh?.token
      case .none: return tokens?.token
      }
    } catch {
      guard let stale = tokens?.token else { throw error }
      return stale
    }
  }

  func signOut(onLocalSignOut: @Sendable () async -> Void = {}) async throws {
    try signOutMarker?.record()
    let token = tokens?.token
    refresh?.cancel()
    refresh = nil
    refreshRun += 1
    forgetSession()
    await onLocalSignOut()
    guard let token else { return }
    try? await transport.signOut(token: token)
  }

  func forgetDeletedAccount() {
    refresh?.cancel()
    refresh = nil
    refreshRun += 1
    forgetSession()
  }

  private func forgetSession() {
    storageUnavailable = false
    setTokens(nil)
    try? signOutMarker?.record()
    if vault.write(nil) { try? signOutMarker?.clear() }
  }

  private func refreshed() async throws -> AuthTokens? {
    try await startRefresh()?.value
  }

  private func startRefresh() -> Task<AuthTokens?, Error>? {
    if let refresh { return refresh }
    guard let refreshToken = tokens?.refreshToken else { return nil }
    refreshRun += 1
    let run = refreshRun
    let task = Task { () async throws -> AuthTokens? in
      defer { if refreshRun == run { refresh = nil } }
      let fresh = try await transport.signIn(SignInRequest(refreshToken: refreshToken)).tokens
      guard tokens?.refreshToken == refreshToken else { return tokens }
      guard let fresh else {
        forgetSession()
        refused.yield()
        return nil
      }
      vault.write(fresh)
      setTokens(fresh)
      return fresh
    }
    refresh = task
    return task
  }

  private static func value(of task: Task<AuthTokens?, Error>, within limit: Duration) async throws -> AuthTokens?? {
    let waiter = FirstResult<AuthTokens??>()
    return try await withCheckedThrowingContinuation { continuation in
      waiter.set(continuation)
      Task { waiter.resume(with: await task.result.map { .some($0) }) }
      Task {
        try? await Task.sleep(for: limit)
        waiter.resume(with: .success(.none))
      }
    }
  }

  private func setTokens(_ fresh: AuthTokens?) {
    if vault is KeychainTokenVault {
      let before = tokens.flatMap { JWT.claims(of: $0.token)?.sub }
      let after = fresh.flatMap { JWT.claims(of: $0.token)?.sub }
      if after == nil || before != after { ShareAccess.clear() }
    }
    held = fresh.map { ($0, now()) }
  }
}

private final class FirstResult<Value: Sendable>: Sendable {
  private let waiting = Mutex<CheckedContinuation<Value, any Error>?>(nil)

  func set(_ continuation: CheckedContinuation<Value, any Error>) {
    waiting.withLock { $0 = continuation }
  }

  func resume(with result: Result<Value, any Error>) {
    waiting.withLock { $0.take() }?.resume(with: result)
  }
}
