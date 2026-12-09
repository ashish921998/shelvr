import Combine
import ConvexMobile
import Foundation
import Observation
import ShelvrInbox

@MainActor @Observable
public final class Backend {
  public enum Status: Sendable, Equatable {
    case starting
    case signedOut
    case signedIn
    case offline
  }

  public private(set) var sessionGeneration = UUID()
  public private(set) var status = Status.starting {
    didSet { if status != oldValue { sessionGeneration = UUID() } }
  }
  public let environment: AppEnvironment
  public let client: ConvexClientWithAuth<String>
  private let session: AuthSession
  @ObservationIgnored private var authWatch: AnyCancellable?
  @ObservationIgnored private var starting: Task<Void, Never>?
  @ObservationIgnored var preparingSiri: (subject: String, task: Task<Void, Error>)?
  @ObservationIgnored var siriDrain: Task<Void, Never>?
  @ObservationIgnored var siriDrainRequested = false
  @ObservationIgnored var siriBacklog = SiriRevocationBacklog()
  @ObservationIgnored private let deletion = AccountDeletion()
  @ObservationIgnored private var registeringPush: Task<Void, Error>?
  private var signingOut = false
  private var connectedUserID: String?
  @ObservationIgnored private var signingIn = false
  @ObservationIgnored private let connectPatience: Duration
  @ObservationIgnored private var pendingConnect: UUID?

  public var userID: String? { status == .signedIn && !signingOut && !deletion.isRunning ? connectedUserID : nil }

  public convenience init(environment: AppEnvironment) {
    let session = AuthSession(
      transport: ConvexHTTPAuthTransport(deployment: environment.convexURL),
      vault: KeychainTokenVault(),
      signOutMarker: SignOutMarker(url: URL.applicationSupportDirectory.appending(path: "pending-sign-out")))
    self.init(environment: environment, session: session)
  }

  init(environment: AppEnvironment, session: AuthSession, client: ConvexClientWithAuth<String>? = nil,
    connectPatience: Duration = .seconds(8)) {
    self.environment = environment
    self.session = session
    self.connectPatience = connectPatience
    self.client = client ?? ConvexClientWithAuth(
      deploymentUrl: environment.convexURL.absoluteString,
      authProvider: SessionAuthProvider(session: session))
    authWatch = self.client.authState
      .receive(on: DispatchQueue.main)
      .sink { [weak self] state in
        MainActor.assumeIsolated {
          guard let self, self.status == .signedIn, !self.signingOut,
            case .unauthenticated = state
          else { return }
          self.connectedUserID = nil
          self.status = .offline
          self.settleRefusedSession(self.sessionGeneration)
        }
      }
  }

  private func settleRefusedSession(_ generation: UUID) {
    Task {
      let held = await session.isSignedIn
      guard !held, status == .offline, sessionGeneration == generation else { return }
      status = .signedOut
    }
  }

  public func offlineAccountID() async -> String? {
    guard status == .offline else { return nil }
    return await session.cachedAccountID
  }

  public func start() async {
    await deletion.wait()
    retrySiriRevocations()
    if let starting { return await starting.value }
    let task = Task { await resume() }
    starting = task
    await task.value
    starting = nil
  }

  private func resume() async {
    guard status != .signedIn else { return }
    await session.restore()
    guard await session.isSignedIn else {
      if await session.isStorageUnavailable {
        status = .offline
        return
      }
      if KeychainTokenVault().isAbsent, let old = SiriCredential.stored() { retireSiri(old) }
      retrySiriRevocations()
      status = .signedOut
      return
    }
    await connect()
  }

  public func signIn(_ credential: SignInCredential, welcome: WelcomeHandoff.Purpose? = nil) async throws {
    await deletion.wait()
    guard status == .signedOut, !signingIn else { throw AuthSessionError.signInRefused }
    signingIn = true
    defer { signingIn = false }
    try await session.signIn(credential) { tokens in
      WelcomeHandoff.stage(welcome, subject: JWT.claims(of: tokens.token)?.sub, defaults: .standard)
    }
    await connect()
  }

  public func startOAuth(provider: String) async throws -> OAuthStart {
    await deletion.wait()
    return try await session.startOAuth(provider: provider, redirectTo: environment.oauthRedirect)
  }

  private var pushTokens: PushTokenStore { PushTokenStore(serviceURL: environment.convexURL) }

  public func registerPush(_ token: String, native: Data, exchange: ExpoPushRequest, installation: PushInstallation, locale: String, generation: UUID) async throws {
    guard mayRegisterPush(generation) else { throw CancellationError() }
    let previous = registeringPush
    let task = Task {
      _ = await previous?.result
      guard let bearer = try await session.validToken() else { throw AuthSessionError.notSignedIn }
      guard mayRegisterPush(generation) else { throw CancellationError() }
      let identity = try PushTokenStore.registrationID(bearer: bearer, installSecret: installation.secret)
      try await pushTokens.registerFresh(token, native: native, for: identity) { record in
        try await registerInstallation(record, exchange: exchange, installation: installation, locale: locale, bearer: bearer)
      } unregister: { old in
        try await unregisterInstallation(old, installation: installation)
      }
    }
    registeringPush = task
    try await task.value
  }

  public func mayRegisterPush(_ generation: UUID) -> Bool {
    status == .signedIn && sessionGeneration == generation && !signingOut && !deletion.isRunning
  }

  public func ownsPushRegistration(_ registrationID: String, installSecret: String) async -> Bool {
    let live: Set<Status> = [.signedIn, .offline]
    let generation = sessionGeneration
    guard live.contains(status), !signingOut, let subject = await session.subject, !subject.isEmpty,
      sessionGeneration == generation, live.contains(status), !signingOut
    else { return false }
    let ours = PushTokenStore.registrationID(subject: subject, installSecret: installSecret)
    return UUID(uuidString: registrationID) == ours
  }

  public func finishPushRevocation(installation: PushInstallation, generation: UUID,
    suspend: @escaping @MainActor () -> Void) async throws -> Set<String> {
    var verified = Set<String>()
    let previous = registeringPush
    let task = Task {
      _ = await previous?.result
      guard sessionGeneration == generation, status == .signedOut || mayRegisterPush(generation) else {
        throw CancellationError()
      }
      let bearer = status == .signedIn ? try await session.validToken() : nil
      guard sessionGeneration == generation, status == .signedOut || mayRegisterPush(generation) else {
        throw CancellationError()
      }
      if status == .signedIn && bearer == nil { throw AuthSessionError.notSignedIn }
      let identity = try bearer.map { try PushTokenStore.registrationID(bearer: $0, installSecret: installation.secret) }
      try await pushTokens.retireStale(keeping: identity, suspend: suspend) { record in
        try await unregisterInstallation(record, installation: installation)
      }
      if let identity {
        verified = try pushTokens.verifiedAPNSDigests(for: identity)
      }
    }
    registeringPush = task
    try await task.value
    return verified
  }

  private func registerInstallation(_ record: PushRegistrationRecord, exchange: ExpoPushRequest, installation: PushInstallation, locale: String, bearer: String) async throws {
    try await PushTransport(deployment: environment.convexURL).registerDevice(record, exchange: exchange,
      installSecret: installation.secret, locale: locale, bearer: bearer)
  }

  private func unregisterInstallation(_ record: PushRegistrationRecord, installation: PushInstallation) async throws {
    try await PushTransport(deployment: environment.convexURL).call("notifications:unregisterInstallation", args: [
      "token": record.token, "installSecret": installation.secret, "registrationId": record.registrationId
    ])
  }

  public func signOut() async throws {
    await deletion.wait()
    guard status == .signedIn || status == .offline, !signingOut else { return }
    signingOut = true
    let siri = SiriCredential.current()
    let authorization = KeychainTokenVault().read()?.token
    do {
      try await session.signOut {
        if let siri { await self.retireSiri(siri) }
        await self.disconnect()
        if let siri, let authorization,
          siri.siteURL == SiriRevocations.site(for: self.environment.convexURL)?.absoluteString,
          JWT.claims(of: authorization)?.sub == siri.subject {
          await self.revokeSiriToken(siri.token, authorization: authorization)
        } else { await self.retrySiriRevocations() }
      }
    } catch {
      signingOut = false
      throw error
    }
  }

  private func retireSiri(_ credential: SiriCredential) {
    do {
      try credential.enqueueRevocation()
      credential.removeIfCurrent()
    } catch {}
  }

  public func deleteAccount() async throws {
    try await deletion.perform(allowed: status == .signedIn && !signingOut) {
      try await self.client.mutation("users:deleteCurrentUserAccount")
    } afterAcceptance: {
      if let credential = SiriCredential.current() { self.retireSiri(credential) }
      await self.session.forgetDeletedAccount()
      await self.disconnect()
      self.retrySiriRevocations()
    }
  }

  private func disconnect() async {
    if pendingConnect == nil {
      await client.logout()
    } else {
      pendingConnect = nil
      Task { await client.logout() }
    }
    connectedUserID = nil
    status = .signedOut
    signingOut = false
  }

  public func saveQueuedSiriNote(_ text: String, operationID: String, spaceID: String?, owner: String,
    checkpoint: () throws -> Void) async throws {
    let generation = sessionGeneration
    func checkOwner() throws {
      try checkpoint()
      guard userID == owner, sessionGeneration == generation else { throw ShareInboxError.ownerChanged }
    }
    try checkOwner()
    guard let bearer = try await session.validToken(), AuthTokens.ownerID(for: bearer) == owner else {
      throw ShareInboxError.ownerChanged
    }
    try checkOwner()
    let transport = ConvexHTTPAuthTransport(deployment: environment.convexURL)
    var args = ["text": text, "operationId": operationID, "saveSource": SaveSource.siri.rawValue]
    args["spaceId"] = spaceID
    if case .folderUnavailable = try await transport.saveSiriNote(args, authorization: bearer) {
      try checkOwner()
      args["spaceId"] = nil
      _ = try await transport.saveSiriNote(args, authorization: bearer)
    }
    try checkOwner()
  }

  public func query<T: Decodable>(_ name: String, with args: [String: ConvexEncodable?] = [:], as type: T.Type) -> some AsyncSequence<T, any Error> {
    queryPublisher(name, with: args, as: type).values
  }

  public func queryPublisher<T: Decodable>(_ name: String, with args: [String: ConvexEncodable?] = [:], as type: T.Type) -> AnyPublisher<T, any Error> {
    client.resubscribing(to: name, with: args, yielding: type)
  }

  private func connect() async {
    let attempt = UUID()
    pendingConnect = attempt
    let patience = Task {
      try? await Task.sleep(for: connectPatience)
      guard !Task.isCancelled, status == .starting else { return }
      status = .offline
    }
    let result = await client.login()
    patience.cancel()
    guard pendingConnect == attempt else { return }
    pendingConnect = nil
    switch result {
    case let .success(token):
      connectedUserID = AuthTokens.ownerID(for: token)
      if let account = connectedUserID, let subject = JWT.claims(of: token)?.sub {
        WelcomeHandoff.consume(subject: subject, account: account, defaults: .standard)
      }
      status = .signedIn
    case .failure:
      connectedUserID = nil
      status = await session.isSignedIn ? .offline : .signedOut
    }
  }
}

final class SessionAuthProvider: AuthProvider, Sendable {
  let session: AuthSession

  init(session: AuthSession) {
    self.session = session
  }

  func login(onIdToken: @Sendable @escaping (String?) -> Void) async throws -> String {
    try await token(reconnecting: false, onIdToken: onIdToken)
  }

  func loginFromCache(onIdToken: @Sendable @escaping (String?) -> Void) async throws -> String {
    try await token(reconnecting: true, onIdToken: onIdToken)
  }

  private func token(reconnecting: Bool, onIdToken: @Sendable (String?) -> Void) async throws -> String {
    guard let token = try await session.validToken(reconnecting: reconnecting) else {
      onIdToken(nil)
      throw AuthSessionError.notSignedIn
    }
    return token
  }

  func logout() async throws {}

  func extractIdToken(from authResult: String) -> String { authResult }
}

extension ConvexClient: @retroactive @unchecked Sendable {}
