import Combine
import ConvexMobile
import Foundation
import Network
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
    didSet {
      if status != oldValue { sessionGeneration = UUID() }
      if status == .signedOut {
        cache.keep(only: nil)
        URLCache.shared.removeAllCachedResponses()
      }
    }
  }
  public private(set) var socketConnected = false
  public private(set) var networkReachable = true
  public var isOffline: Bool { status == .signedIn && (!networkReachable || !socketConnected) }
  public let cache: QueryCache
  public let environment: AppEnvironment
  public let client: BackendClient
  private let session: AuthSession
  private let gate = LoginGate()
  @ObservationIgnored private var authWatch: AnyCancellable?
  @ObservationIgnored private var socketWatch: AnyCancellable?
  @ObservationIgnored private var refusalWatch: Task<Void, Never>?
  @ObservationIgnored private let pathMonitor = NWPathMonitor()
  @ObservationIgnored private var starting: Task<Void, Never>?
  @ObservationIgnored private var preparingShare: (subject: String, task: Task<Void, Error>)?
  @ObservationIgnored var preparingSiri: (subject: String, task: Task<Void, Error>)?
  @ObservationIgnored var siriDrain: Task<Void, Never>?
  @ObservationIgnored var siriDrainRequested = false
  @ObservationIgnored var siriBacklog = SiriRevocationBacklog()
  @ObservationIgnored private let deletion = AccountDeletion()
  @ObservationIgnored private var registeringPush: Task<Void, Error>?
  private var signingOut = false
  private var connectedUserID: String?
  @ObservationIgnored private var signingIn = false

  public var userID: String? { status == .signedIn && !signingOut && !deletion.isRunning ? connectedUserID : nil }

  public convenience init(environment: AppEnvironment) {
    let session = AuthSession(
      transport: ConvexHTTPAuthTransport(deployment: environment.convexURL),
      vault: KeychainTokenVault(),
      signOutMarker: SignOutMarker(url: URL.applicationSupportDirectory.appending(path: "pending-sign-out")))
    self.init(environment: environment, session: session,
      sdk: ConvexClientWithAuth(deploymentUrl: environment.convexURL.absoluteString,
        authProvider: SessionAuthProvider(session: session)),
      cache: QueryCache(directory: URL.cachesDirectory.appending(path: "offline-queries", directoryHint: .isDirectory)))
  }

  init(environment: AppEnvironment, session: AuthSession, sdk: ConvexClientWithAuth<String>,
    cache: QueryCache = QueryCache(directory: URL.temporaryDirectory.appending(path: "offline-queries-\(UUID().uuidString)"))) {
    self.environment = environment
    self.session = session
    self.cache = cache
    self.client = BackendClient(sdk: sdk, gate: gate)
    authWatch = client.sdk.authState
      .receive(on: DispatchQueue.main)
      .sink { [weak self] state in
        MainActor.assumeIsolated {
          guard let self, self.status == .signedIn, !self.signingOut, !self.gate.isHolding,
            case .unauthenticated = state
          else { return }
          self.connectedUserID = nil
          self.status = .offline
          self.settleRefusedSession(self.sessionGeneration)
        }
      }
    socketWatch = client.sdk.watchWebSocketState()
      .receive(on: DispatchQueue.main)
      .sink { [weak self] state in
        MainActor.assumeIsolated { self?.socketConnected = state == .connected }
      }
    pathMonitor.pathUpdateHandler = { [weak self] path in
      let reachable = path.status == .satisfied
      Task { @MainActor in self?.networkReachable = reachable }
    }
    pathMonitor.start(queue: DispatchQueue(label: "app.shelvr.network-path"))
    refusalWatch = Task { [weak self, refusals = session.refusals] in
      for await _ in refusals where self?.gate.isHolding == false { await self?.sessionRefused() }
    }
  }

  private func sessionRefused() async {
    let generation = sessionGeneration
    guard status == .signedIn, !signingOut, await !session.isSignedIn, sessionGeneration == generation, !signingOut
    else { return }
    connectedUserID = nil
    status = .offline
    let offline = sessionGeneration
    await client.logout()
    settleRefusedSession(offline)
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
    let account = await session.cachedAccountID
    await connect(adopting: status == .starting ? account : nil)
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

  public func prepareShare(owner: String) async throws {
    guard userID == owner, let subject = SiriCredential.currentSubject,
      subject.hasPrefix(owner + "|"), ShareAccess.token(for: owner, subject: subject) == nil else { return }
    if let preparingShare, preparingShare.subject == subject { return try await preparingShare.task.value }
    let task = Task { try await issueShareToken(owner: owner, subject: subject) }
    preparingShare = (subject, task)
    defer { if preparingShare?.subject == subject { preparingShare = nil } }
    try await task.value
  }

  private func issueShareToken(owner: String, subject: String) async throws {
    guard userID == owner, subject == SiriCredential.currentSubject else { return }
    let token: String = try await client.action("appIntents:issueShareToken")
    do {
      guard userID == owner, subject == SiriCredential.currentSubject else { throw AuthSessionError.notSignedIn }
      try ShareAccess.store(token: token, owner: owner, subject: subject)
    } catch {
      rememberSiriRevocation(token)
      retrySiriRevocations()
      throw error
    }
  }

  public func signOut() async throws {
    await deletion.wait()
    guard status == .signedIn || status == .offline, !signingOut else { return }
    signingOut = true
    let share = (connectedUserID ?? ShareInbox.system()?.activeOwner).flatMap { ShareAccess.token(for: $0) }
    let siri = SiriCredential.current()
    let authorization = KeychainTokenVault().read()?.token
    do {
      try await session.signOut {
        if let share {
          await self.rememberSiriRevocation(share)
          await self.retrySiriRevocations()
        }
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
    try await deletion.perform(account: userID) {
      try await self.client.mutation("users:deleteCurrentUserAccount")
    } afterAcceptance: {
      if let credential = SiriCredential.current() { self.retireSiri(credential) }
      await self.session.forgetDeletedAccount()
      await self.disconnect()
      self.retrySiriRevocations()
    }
  }

  private func disconnect() async {
    await client.logout()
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

  public func query<T: Decodable>(_ name: String, with args: [String: ConvexEncodable?] = [:], as type: T.Type,
    live: Bool = false) -> some AsyncSequence<T, any Error> {
    queryPublisher(name, with: args, as: type, live: live).values
  }

  public func queryPublisher<T: Decodable>(_ name: String, with args: [String: ConvexEncodable?] = [:], as type: T.Type,
    live: Bool = false) -> AnyPublisher<T, any Error> {
    guard !live else { return client.resubscribing(to: name, with: args, yielding: type) }
    return QueryCache.values(of: fetchedPublisher(name, with: args, as: type))
  }

  public func fetchedQuery<T: Decodable>(_ name: String, with args: [String: ConvexEncodable?] = [:], as type: T.Type)
    -> some AsyncSequence<Fetched<T>, any Error> {
    fetchedPublisher(name, with: args, as: type).values
  }

  func current<T: Decodable & Sendable>(_ name: String, as type: T.Type, within seconds: Double) async throws
    -> Fetched<T>? {
    try await withDeadline(seconds) { [self] in
      var held: Fetched<T>?
      do {
        for try await fetched in fetchedQuery(name, as: type) {
          held = fetched
          if !fetched.cached { return fetched }
        }
      } catch {
        if held == nil, !Task.isCancelled { throw error }
      }
      return held
    }
  }

  func withDeadline<T: Sendable>(_ seconds: Double, _ read: @escaping () async throws -> T) async throws -> T {
    let work = Task { try await read() }
    let timer = Task {
      try? await Task.sleep(for: .seconds(seconds))
      work.cancel()
    }
    defer { timer.cancel() }
    return try await withTaskCancellationHandler { try await work.value } onCancel: { work.cancel() }
  }

  private func fetchedPublisher<T: Decodable>(_ name: String, with args: [String: ConvexEncodable?], as type: T.Type)
    -> AnyPublisher<Fetched<T>, any Error> {
    guard QueryCache.browsing.contains(name), let account = userID, let key = QueryCache.key(name, args: args) else {
      return QueryCache.live(client.resubscribing(to: name, with: args, yielding: type))
    }
    let cache = cache
    let fresh = QueryCache.decoded(client.resubscribing(to: name, with: args, yielding: JSONValue.self), as: type)
      .receive(on: DispatchQueue.main)
      .map { [weak self] row -> T in
        MainActor.assumeIsolated {
          if self?.userID == account { cache.write(row.data, account: account, key: key) }
        }
        return row.value
      }
    return cacheFirst(cached: cache.cached(type, account: account, key: key), live: fresh.eraseToAnyPublisher())
  }

  private func connect(adopting account: String? = nil) async {
    gate.hold()
    if let account {
      connectedUserID = account
      cache.keep(only: account)
      status = .signedIn
    }
    let generation = sessionGeneration
    let result = await client.login()
    guard sessionGeneration == generation, !signingOut else { return gate.release() }
    switch result {
    case let .success(token):
      let owner = AuthTokens.ownerID(for: token)
      let adopted = status == .signedIn && connectedUserID == owner
      if !adopted {
        connectedUserID = owner
        cache.keep(only: owner)
      }
      if let owner, let subject = JWT.claims(of: token)?.sub {
        WelcomeHandoff.consume(subject: subject, account: owner, defaults: .standard)
      }
      if status != .signedIn { status = .signedIn } else if !adopted { sessionGeneration = UUID() }
      gate.release()
      await sessionRefused()
    case .failure:
      let isSignedIn = await session.isSignedIn
      defer { gate.release() }
      guard sessionGeneration == generation, !signingOut else { return }
      connectedUserID = nil
      status = isSignedIn ? .offline : .signedOut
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

public struct BackendClient: @unchecked Sendable, PhotoMutationClient {
  fileprivate let sdk: ConvexClientWithAuth<String>
  private let gate: LoginGate

  fileprivate init(sdk: ConvexClientWithAuth<String>, gate: LoginGate) {
    self.sdk = sdk
    self.gate = gate
  }

  fileprivate func login() async -> Result<String, Error> { await sdk.login() }

  fileprivate func logout() async {
    await gate.wait()
    await sdk.logout()
  }

  private func passGate() async throws {
    guard gate.isHolding else { return }
    await gate.wait()
    try Task.checkCancellation()
  }

  fileprivate func resubscribing<T: Decodable>(to name: String, with args: [String: ConvexEncodable?], yielding type: T.Type)
    -> AnyPublisher<T, any Error> {
    gate.after(sdk.resubscribing(to: name, with: args, yielding: type))
  }

  @concurrent public func mutation<T: Decodable>(_ name: String, with args: [String: ConvexEncodable?]? = nil) async throws -> T {
    try await passGate()
    return try await sdk.mutation(name, with: args)
  }

  @concurrent public func mutation(_ name: String, with args: [String: ConvexEncodable?]? = nil) async throws {
    try await passGate()
    try await sdk.mutation(name, with: args)
  }

  @concurrent public func action<T: Decodable>(_ name: String, with args: [String: ConvexEncodable?]? = nil) async throws -> T {
    try await passGate()
    return try await sdk.action(name, with: args)
  }

  @concurrent public func action(_ name: String, with args: [String: ConvexEncodable?]? = nil) async throws {
    try await passGate()
    try await sdk.action(name, with: args)
  }

  @concurrent public func readOnlyAction<T: Decodable>(_ name: String, with args: [String: ConvexEncodable?]? = nil) async throws -> T {
    try await sdk.readOnlyAction(name, with: args)
  }
}

extension ConvexClient {
  @concurrent func readOnlyAction<T: Decodable>(_ name: String, with args: [String: ConvexEncodable?]? = nil) async throws -> T {
    do {
      return try await action(name, with: args)
    } catch where lostConnection(error) {
      return try await action(name, with: args)
    }
  }
}
