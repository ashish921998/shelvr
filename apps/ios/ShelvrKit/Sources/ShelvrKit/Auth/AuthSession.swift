import Foundation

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
  private var held: (tokens: AuthTokens, receivedAt: Date?)?
  private var refresh: Task<AuthTokens?, Error>?
  private var lastReconnect: (token: String, at: Date)?
  private var storageUnavailable = false
  private static let refreshMargin: TimeInterval = 300
  private static let reconnectWindow: TimeInterval = 20
  private static let freshTokenAge: TimeInterval = 60

  init(
    transport: any AuthTransport,
    vault: any TokenVault,
    signOutMarker: SignOutMarker? = nil,
    now: @escaping @Sendable () -> Date = Date.init
  ) {
    self.transport = transport
    self.vault = vault
    self.signOutMarker = signOutMarker
    self.now = now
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
      return try await refreshed()?.token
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
    forgetSession()
    await onLocalSignOut()
    guard let token else { return }
    try? await transport.signOut(token: token)
  }

  func forgetDeletedAccount() {
    refresh?.cancel()
    refresh = nil
    forgetSession()
  }

  private func forgetSession() {
    storageUnavailable = false
    setTokens(nil)
    try? signOutMarker?.record()
    if vault.write(nil) { try? signOutMarker?.clear() }
  }

  private func refreshed() async throws -> AuthTokens? {
    if let refresh { return try await refresh.value }
    guard let refreshToken = tokens?.refreshToken else { return nil }
    let task = Task { () async throws -> AuthTokens? in
      let fresh = try await transport.signIn(SignInRequest(refreshToken: refreshToken)).tokens
      guard tokens?.refreshToken == refreshToken else { return tokens }
      guard let fresh else {
        forgetSession()
        return nil
      }
      vault.write(fresh)
      setTokens(fresh)
      return fresh
    }
    refresh = task
    defer { if refresh == task { refresh = nil } }
    return try await task.value
  }

  private func setTokens(_ fresh: AuthTokens?) {
    held = fresh.map { ($0, now()) }
  }
}
