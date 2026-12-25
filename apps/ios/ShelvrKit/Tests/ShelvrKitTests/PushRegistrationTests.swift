import Foundation
import Security
import Testing
@testable import ShelvrKit

@Test func usesTheExistingExpoInstallationAndAPNsRequestShape() throws {
  let request = ExpoPushRequest(bundleID: "app.shelvr.save.preview", apns: Data([0, 10, 255]),
    installation: "ABC", development: true)
  let object = try #require(JSONSerialization.jsonObject(with: JSONEncoder().encode(request)) as? [String: Any])
  #expect(object["deviceToken"] as? String == "000aff")
  #expect(object["type"] as? String == "apns")
  #expect(object["deviceId"] as? String == "abc")
  #expect(object["development"] as? Bool == true)
  #expect(object["projectId"] as? String == "c6c97aa7-6676-47a1-8ffc-9a1339c2bc19")
  #expect(object["nativeKind"] == nil)
  #expect(request.nativeKind == "apns-sandbox")
  #expect(ExpoPushRequest(bundleID: "app.shelvr.save", apns: Data([1]), installation: "ABC", development: false).nativeKind == "apns")
}

private final class NativeTokenRegistration: URLProtocol, @unchecked Sendable {
  override class func canInit(with request: URLRequest) -> Bool { true }
  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
  override func stopLoading() {}
  override func startLoading() {
    var body = Data()
    if let stream = request.httpBodyStream {
      stream.open()
      var buffer = [UInt8](repeating: 0, count: 1024)
      while stream.hasBytesAvailable {
        let count = stream.read(&buffer, maxLength: buffer.count)
        if count <= 0 { break }
        body.append(contentsOf: buffer[0..<count])
      }
      stream.close()
    }
    let object = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any]
    let args = object?["args"] as? [String: String]
    let exact = object?["path"] as? String == "notifications:registerDevice"
      && args?["platform"] == "ios" && args?["nativeToken"] == "000aff" && args?["nativeKind"] == "apns-sandbox"
    let response = HTTPURLResponse(url: request.url!, statusCode: exact ? 200 : 400, httpVersion: nil, headerFields: nil)!
    client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
    client?.urlProtocol(self, didLoad: Data((exact ? #"{"status":"success"}"# : #"{"status":"error"}"#).utf8))
    client?.urlProtocolDidFinishLoading(self)
  }
}

@Test func registerDeviceSendsTheLowercaseAPNsTokenAndItsEnvironment() async throws {
  let config = URLSessionConfiguration.ephemeral
  config.protocolClasses = [NativeTokenRegistration.self]
  let transport = PushTransport(deployment: URL(string: "https://example.convex.cloud")!, session: URLSession(configuration: config))
  let exchange = ExpoPushRequest(bundleID: "app.shelvr.save.preview", apns: Data([0, 10, 255]), installation: "ABC", development: true)
  try await transport.registerDevice(PushRegistrationRecord(token: "expo", registrationId: UUID().uuidString),
    exchange: exchange, installSecret: "fixture", locale: "en", bearer: "account")
  let production = ExpoPushRequest(bundleID: "app.shelvr.save", apns: Data([0, 10, 255]), installation: "ABC", development: false)
  await #expect(throws: URLError(.badServerResponse)) {
    try await transport.registerDevice(PushRegistrationRecord(token: "expo", registrationId: UUID().uuidString),
      exchange: production, installSecret: "fixture", locale: "en", bearer: "account")
  }
}

@MainActor @Test func retirementOnlyRemovesTheOldGenerationWhenTwoAccountsReuseAToken() async throws {
  let store = PushTokenStore(serviceURL: URL(string: "https://example.convex.cloud")!, keychainService: "test.shelvr.push.\(UUID().uuidString)")
  defer { try? store.write([]) }
  let current = UUID()
  let old = PushRegistrationRecord(token: "reused", registrationId: UUID().uuidString)
  let replacement = PushRegistrationRecord(token: "reused", registrationId: current.uuidString)
  try store.write([old, replacement])
  var order: [String] = []
  try await store.retireStale(keeping: current, suspend: { order.append("suspend") }) {
    #expect($0 == old)
    order.append("unregister")
  }
  #expect(order == ["suspend", "unregister"])
  #expect(try store.read() == [replacement])
  try await store.retireStale(keeping: current, suspend: { Issue.record("Current registration must stay enrolled") }) { _ in
    Issue.record("Unexpected revocation of the new account")
  }
}

@MainActor @Test func failedOfflineCleanupIsRetriedBeforeEnrollingTheNextAccount() async throws {
  let store = PushTokenStore(serviceURL: URL(string: "https://example.convex.cloud")!, keychainService: "test.shelvr.push.\(UUID().uuidString)")
  defer { try? store.write([]) }
  let one = PushRegistrationRecord(token: "one", registrationId: UUID().uuidString)
  let two = PushRegistrationRecord(token: "two", registrationId: UUID().uuidString)
  try store.write([one, two])
  await #expect(throws: URLError.self) {
    try await store.retireStale(keeping: nil, suspend: {}) {
      if $0 == two { throw URLError(.notConnectedToInternet) }
    }
  }
  #expect(try store.read() == [two])
  var retried: [PushRegistrationRecord] = []
  try await store.retireStale(keeping: UUID(), suspend: {}) { retried.append($0) }
  #expect(retried == [two])
  #expect(try store.read().isEmpty)
}

@Test func aRestoredSessionReusesItsRegistrationIDButAnotherSignInDoesNot() throws {
  func bearer(_ subject: String, expiration: Int) -> String {
    let claims = Data("{\"sub\":\"\(subject)\",\"iat\":1,\"exp\":\(expiration)}".utf8).base64EncodedString()
    return "header.\(claims).signature"
  }
  let first = try PushTokenStore.registrationID(bearer: bearer("account|session1", expiration: 20), installSecret: "installation")
  #expect(try PushTokenStore.registrationID(bearer: bearer("account|session1", expiration: 40), installSecret: "installation") == first)
  #expect(try PushTokenStore.registrationID(bearer: bearer("account|session2", expiration: 40), installSecret: "installation") != first)
  #expect(PushTokenStore.registrationID(subject: "account|session1", installSecret: "installation") == first)
  #expect(PushTokenStore.registrationID(subject: "account|session1", installSecret: "other") != first)
  #expect(try PushTokenStore.registrationID(bearer: bearer("another|session2", expiration: 40), installSecret: "installation") != first)
}

@MainActor @Test func aRestoredArrayWithTwoPhonesOnlyRegistersTheFreshExchangeMatch() async throws {
  let baseService = "test.shelvr.upgrade.\(UUID())"
  let store = PushTokenStore(serviceURL: URL(string: "https://test.convex.cloud")!, keychainService: baseService + ":no-auth")
  defer { try? store.write([]); try? store.writeLegacy([], service: baseService) }
  try store.writeLegacy(["original-phone", "replacement-phone"], service: baseService)
  let generation = UUID()
  let apns = Data([1])
  var delivery = PushDeliveryState()
  let pauseBeforeProbe = delivery.prepare(generation: generation, verified: [])
  let pauseAfterCallback = delivery.receive(apns)
  #expect(pauseBeforeProbe && !pauseAfterCallback)
  #expect(!delivery.permitsPresentation)
  let config = URLSessionConfiguration.ephemeral
  config.protocolClasses = [UnavailableExpo.self]
  let exchange = ExpoPushRequest(bundleID: "app.shelvr.save.preview", apns: apns, installation: "install", development: true)
  await #expect(throws: URLError(.badServerResponse)) { try await exchange.exchange(session: URLSession(configuration: config)) }
  #expect(try store.read().isEmpty)
  #expect(try store.legacyTokens(service: baseService) == ["original-phone", "replacement-phone"])
  var registered: [String] = []
  try await store.registerFresh("replacement-phone", native: apns, for: generation, register: { registered.append($0.token) }) { _ in
    Issue.record("The original phone must not be revoked")
  }
  #expect(registered == ["replacement-phone"])
  #expect(try store.legacyTokens(service: baseService) == ["original-phone"])
  #expect(try store.read().first?.apnsDigest == PushDeliveryState.digest(apns))
  let resumed = delivery.confirm(apns, generation: generation)
  #expect(resumed && delivery.permitsPresentation)
}

private final class UnavailableExpo: URLProtocol, @unchecked Sendable {
  override class func canInit(with request: URLRequest) -> Bool { true }
  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
  override func stopLoading() {}
  override func startLoading() {
    let response = HTTPURLResponse(url: request.url!, statusCode: 503, httpVersion: nil, headerFields: nil)!
    client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
    client?.urlProtocolDidFinishLoading(self)
  }
}

private func expoKey(_ value: String, service: String) -> [String: Any] {
  let bytes = Data(value.utf8)
  return [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
    kSecAttrGeneric as String: bytes, kSecAttrAccount as String: bytes]
}

@MainActor @Test func backupRestoredExpoTokensCannotBeAssignedToTheNewPhonesAccount() async throws {
  let oldDevice = "test.original.\(UUID())"
  let newDevice = "test.restored.\(UUID())"
  let oldService = "test.secure.\(UUID())"
  let secretService = oldService + ":no-auth"
  let store = PushTokenStore(serviceURL: URL(string: "https://example.convex.cloud")!, keychainService: secretService)
  let deviceKey = expoKey("EXDeviceInstallationUUIDKey", service: oldDevice)
  let secretKey = expoKey("notification-install-secret", service: oldService)
  let restoredTokens = expoKey("notification-tokens-https___example.convex.cloud", service: secretService)
  defer {
    for item in [deviceKey, secretKey, restoredTokens, expoKey("notification-install-secret", service: secretService),
      expoKey("swift-notification-installation-id", service: newDevice),
      expoKey("swift-notification-installation-secret", service: newDevice + ".push-secret")] { _ = Keychain.delete(item) }
    try? store.write([])
  }
  #expect(Keychain.write(Data("ORIGINAL".utf8), to: deviceKey, accessibility: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly))
  #expect(Keychain.write(Data("copied-secret".utf8), to: secretKey))
  #expect(Keychain.write(Data(#"["old-phone-token"]"#.utf8), to: restoredTokens))
  let restored = try PushInstallation(bundleID: newDevice, expoSecretService: secretService, oldSecretService: oldService)
  #expect(!restored.hasExpoDeviceIdentity && restored.id != "original" && restored.secret != "copied-secret")
  let reopened = try PushInstallation(bundleID: newDevice, expoSecretService: secretService, oldSecretService: oldService)
  #expect(!reopened.hasExpoDeviceIdentity && reopened.id == restored.id && reopened.secret == restored.secret)
  #expect(try store.legacyTokens() == ["old-phone-token"])
  #expect(try store.read().isEmpty)
  try store.writeLegacy([])
  let same = try PushInstallation(bundleID: oldDevice, expoSecretService: secretService, oldSecretService: oldService)
  #expect(same.hasExpoDeviceIdentity && same.id == "original" && same.secret == "copied-secret")
}

private final class OtherPushOwner: URLProtocol, @unchecked Sendable {
  override class func canInit(with request: URLRequest) -> Bool { true }
  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
  override func stopLoading() {}
  override func startLoading() {
    let response = HTTPURLResponse(url: request.url!, statusCode: 560, httpVersion: nil, headerFields: nil)!
    client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
    client?.urlProtocol(self, didLoad: Data(#"{"status":"error","errorData":{"code":"notification_token_owned_by_another_account"}}"#.utf8))
    client?.urlProtocolDidFinishLoading(self)
  }
}

@MainActor @Test func permanentOwnershipRefusalKeepsTheLegacyRecordForAccountRecovery() async throws {
  let endpoint = URL(string: "https://example.convex.cloud")!
  let legacy = "test.ownership.\(UUID())"
  let store = PushTokenStore(serviceURL: endpoint, keychainService: legacy + ":no-auth")
  defer { try? store.write([]); try? store.writeLegacy([], service: legacy) }
  try store.writeLegacy(["original"], service: legacy)
  let config = URLSessionConfiguration.ephemeral
  config.protocolClasses = [OtherPushOwner.self]
  let transport = PushTransport(deployment: endpoint, session: URLSession(configuration: config))
  await #expect(throws: PushRegistrationError.ownedByAnotherAccount) {
    try await PushRetry.run(while: { true }, sleep: { _ in Issue.record("Permanent ownership refusals must not retry") }) {
      try await store.registerFresh("original", native: Data([1]), for: UUID(), register: { record in
        try await transport.call("notifications:registerDevice", args: ["token": record.token,
          "installSecret": "fixture", "registrationId": record.registrationId, "platform": "ios",
          "nativeToken": "01", "nativeKind": "apns"], bearer: "new-account")
      }) { _ in Issue.record("A refused token cannot be revoked as a confirmed registration") }
    }
  }
  #expect(try store.read().allSatisfy { $0.apnsDigest == nil })
  #expect(try store.legacyTokens(service: legacy) == ["original"])
}

@Test func tokenRotationAndLateSessionCallbacksCannotResumeDelivery() {
  let a = UUID(), b = UUID(), previous = Data([1]), rotated = Data([2])
  var delivery = PushDeliveryState()
  let coldStartPaused = delivery.prepare(generation: a, verified: [PushDeliveryState.digest(previous)])
  #expect(coldStartPaused && !delivery.permitsPresentation)
  let confirmedTokenPaused = delivery.receive(previous)
  #expect(!confirmedTokenPaused && delivery.permitsPresentation)
  let rotationPaused = delivery.receive(rotated)
  let staleTokenResumed = delivery.confirm(previous, generation: a)
  #expect(rotationPaused && !staleTokenResumed && !delivery.permitsPresentation)
  delivery = PushDeliveryState()
  let lateCallbackPaused = delivery.receive(rotated)
  #expect(lateCallbackPaused && delivery.token == nil)
  let newAccountPaused = delivery.prepare(generation: b, verified: [])
  let newTokenPaused = delivery.receive(rotated)
  let oldAccountResumed = delivery.confirm(rotated, generation: a)
  let newAccountResumed = delivery.confirm(rotated, generation: b)
  #expect(newAccountPaused && !newTokenPaused && !oldAccountResumed && newAccountResumed)
  #expect(delivery.permitsPresentation)
}

@MainActor @Test func transientRegistrationFailureBacksOffAndRecoversOrStopsOnAccountChange() async throws {
  var waits: [Int] = [], count = 0
  try await PushRetry.run(while: { true }, sleep: { waits.append($0) }) {
    count += 1
    if count < 8 { throw URLError(.notConnectedToInternet) }
  }
  #expect(waits == [2, 4, 8, 16, 32, 60, 60])
  var sameSession = true
  var calls = 0
  await #expect(throws: CancellationError.self) {
    try await PushRetry.run(while: { sameSession }, sleep: { _ in sameSession = false }) {
      calls += 1
      throw URLError(.notConnectedToInternet)
    }
  }
  #expect(calls == 1)
}

@MainActor @Test func transientRefreshFailureKeepsTheLastConfirmedDigestAcrossRelaunch() async throws {
  let endpoint = URL(string: "https://example.convex.cloud")!
  let service = "test.refresh.\(UUID())"
  let store = PushTokenStore(serviceURL: endpoint, keychainService: service)
  defer { try? store.write([]) }
  let session = UUID(), apns = Data([42])
  let confirmed = PushRegistrationRecord(token: "current", registrationId: session.uuidString,
    apnsDigest: PushDeliveryState.digest(apns))
  try store.write([confirmed])
  await #expect(throws: URLError(.timedOut)) {
    try await store.registerFresh("current", native: apns, for: session, register: { _ in
      #expect(try store.read().first?.apnsDigest == confirmed.apnsDigest)
      #expect(try store.verifiedAPNSDigests(for: session).isEmpty)
      throw URLError(.timedOut)
    }) { _ in
      Issue.record("Refreshing the same token must not revoke it")
    }
  }
  let restored = try PushTokenStore(serviceURL: endpoint, keychainService: service).read()
  #expect(restored == [confirmed])
  var delivery = PushDeliveryState()
  let paused = delivery.prepare(generation: UUID(), verified: Set(restored.compactMap(\.apnsDigest)))
  let silenced = delivery.receive(apns)
  #expect(paused && !silenced && delivery.permitsPresentation)
  await #expect(throws: PushRegistrationError.ownedByAnotherAccount) {
    try await store.registerFresh("current", native: apns, for: session, register: { _ in
      throw PushRegistrationError.ownedByAnotherAccount
    }) { _ in Issue.record("An ownership refusal must not revoke anything") }
  }
  #expect(try store.read().first?.apnsDigest == nil)
}

@Test func aRetiredAPNsTokenMustBeProvedAgainAfterRotation() {
  let session = UUID(), first = Data([1]), replacement = Data([2])
  var delivery = PushDeliveryState()
  _ = delivery.prepare(generation: session, verified: [PushDeliveryState.digest(first)])
  _ = delivery.receive(first)
  let replacementPaused = delivery.receive(replacement)
  #expect(delivery.token == nil)
  _ = delivery.receive(replacement)
  let replacementResumed = delivery.confirm(replacement, generation: session)
  let lateFirstPaused = delivery.receive(first)
  #expect(replacementPaused && replacementResumed && lateFirstPaused)
  #expect(!delivery.permitsPresentation)
}

@Test func durableProofRestoresDeliveryAfterTheRegistrationTaskWasCancelled() {
  let session = UUID(), native = Data([1]), other = Data([2])
  var delivery = PushDeliveryState()
  _ = delivery.prepare(generation: session, verified: [])
  _ = delivery.receive(native)
  _ = delivery.prepare(generation: session, verified: [PushDeliveryState.digest(other)])
  #expect(delivery.isProbing && !delivery.permitsPresentation)

  let needsSilence = delivery.prepare(generation: session, verified: [PushDeliveryState.digest(native)])
  #expect(!needsSilence && !delivery.isProbing && delivery.permitsPresentation)
  #expect(delivery.token == native)
}


@MainActor @Test func anInterruptedOwnershipRefusalCannotRestoreAnotherExpoTokensProof() async throws {
  let endpoint = URL(string: "https://example.convex.cloud")!
  let service = "test.refuse-refresh.\(UUID())"
  let store = PushTokenStore(serviceURL: endpoint, keychainService: service)
  defer { try? store.write([]) }
  let registration = UUID()
  let native = Data([42])
  let digest = PushDeliveryState.digest(native)
  let confirmed = PushRegistrationRecord(token: "old", registrationId: registration.uuidString, apnsDigest: digest)
  try store.write([confirmed])
  #expect(try store.verifiedAPNSDigests(for: registration) == [digest])

  var interrupted: [PushRegistrationRecord] = []
  await #expect(throws: PushRegistrationError.ownedByAnotherAccount) {
    try await store.registerFresh("new", native: native, for: registration, register: { _ in
      interrupted = try store.read()
      #expect(try store.verifiedAPNSDigests(for: registration).isEmpty)
      throw PushRegistrationError.ownedByAnotherAccount
    }) { _ in Issue.record("A refused refresh cannot retire another registration") }
  }
  #expect(try store.read().allSatisfy { $0.apnsDigest == nil })
  try store.write(interrupted)
  let reopened = PushTokenStore(serviceURL: endpoint, keychainService: service)
  #expect(try reopened.verifiedAPNSDigests(for: registration).isEmpty)
}

@Test func anExistingRegistrationWithAnAccountBoundProofIsCheckedWithoutRetiringItsToken() {
  var delivery = PushDeliveryState()
  let native = Data([10]), session = UUID()
  let pause = delivery.prepare(generation: session, verified: [PushDeliveryState.digest(native)], alreadyRegistered: true)
  #expect(!pause && !delivery.permitsPresentation)
  let quarantine = delivery.receive(native)
  #expect(!quarantine && delivery.permitsPresentation)
  let replacement = delivery.receive(Data([11]))
  #expect(replacement && !delivery.permitsPresentation)
}

@Test func aDifferentCallbackAfterResumingStopsTheReenrollmentLoop() {
  var delivery = PushDeliveryState()
  let session = UUID(), native = Data([20]), changed = Data([21])
  _ = delivery.prepare(generation: session, verified: [])
  let quarantined = delivery.receive(native)
  let resume = delivery.confirm(native, generation: session)
  #expect(!quarantined && resume)
  let quarantineReplacement = delivery.receive(changed)
  #expect(quarantineReplacement && delivery.defersEnrollment(for: session))
  #expect(!delivery.permitsPresentation)
  _ = delivery.prepare(generation: session, verified: [PushDeliveryState.digest(native)])
  let stale = delivery.receive(native)
  let lateProof = delivery.confirm(changed, generation: session)
  #expect(stale && !lateProof && delivery.rotationDeferred)
  let next = UUID()
  _ = delivery.prepare(generation: next, verified: [])
  #expect(!delivery.rotationDeferred && !delivery.permitsPresentation)
}

@Test func rotationCallbackWhileBackgroundedRetriesAtTheNextForegroundVisit() {
  let session = UUID(), native = Data([30])
  var delivery = PushDeliveryState()
  _ = delivery.prepare(generation: session, verified: [])
  _ = delivery.receive(native)
  _ = delivery.confirm(native, generation: session)
  _ = delivery.enteredBackground()
  _ = delivery.receive(Data([31]))
  #expect(delivery.defersEnrollment(for: session))
  let restarted = delivery.resumeAfterBackground()
  #expect(restarted && !delivery.rotationDeferred && !delivery.permitsPresentation)
  let duplicate = delivery.resumeAfterBackground()
  #expect(!duplicate)
}

private struct FakeAPNs {
  let rotatesOnUnregister: Bool
  private var current = Data([1])
  private var registered = false

  init(rotatesOnUnregister: Bool) { self.rotatesOnUnregister = rotatesOnUnregister }

  var live: Data? { registered ? current : nil }

  mutating func unregister() {
    registered = false
    if rotatesOnUnregister { current = Data([current[0] + 1]) }
  }

  mutating func register() -> Data {
    registered = true
    return current
  }
}

private struct EnrollingPhone {
  var session = UUID()
  var apns: FakeAPNs
  var delivery = PushDeliveryState()
  var proven: Set<String> = []

  init(rotatesOnUnregister: Bool) { apns = FakeAPNs(rotatesOnUnregister: rotatesOnUnregister) }

  mutating func enroll() {
    for _ in 0..<5 where !delivery.defersEnrollment(for: session) {
      if delivery.prepare(generation: session, verified: proven, alreadyRegistered: apns.live != nil) { apns.unregister() }
      guard let token = delivery.token else {
        register()
        continue
      }
      proven = [PushDeliveryState.digest(token)]
      if delivery.confirm(token, generation: session) { register() }
      return
    }
  }

  mutating func relaunch() { delivery = PushDeliveryState() }

  private mutating func register() {
    if delivery.receive(apns.register()) { apns.unregister() }
  }
}

@Test(arguments: [true, false]) func aNewPhoneEndsEnrollmentWithTheTokenItProved(rotates: Bool) throws {
  var phone = EnrollingPhone(rotatesOnUnregister: rotates)
  phone.enroll()
  let live = try #require(phone.apns.live)
  #expect(phone.proven == [PushDeliveryState.digest(live)])
  #expect(phone.delivery.permitsPresentation && !phone.delivery.rotationDeferred)
}

@Test(arguments: [true, false]) func aPhoneStuckOnADeadProofRecoversAndKeepsItsTokenAcrossLaunches(rotates: Bool) throws {
  var phone = EnrollingPhone(rotatesOnUnregister: rotates)
  phone.proven = [PushDeliveryState.digest(Data([200]))]
  phone.enroll()
  let live = try #require(phone.apns.live)
  #expect(phone.delivery.permitsPresentation)
  for _ in 0..<3 {
    phone.relaunch()
    phone.enroll()
    #expect(phone.apns.live == live && phone.delivery.permitsPresentation)
  }
}

@Test(arguments: [true, false]) func aTokenReplacedBehindTheAppsBackIsRetiredOnceThenSettles(rotates: Bool) throws {
  var phone = EnrollingPhone(rotatesOnUnregister: rotates)
  let inherited = phone.apns.register()
  phone.proven = [PushDeliveryState.digest(Data([200]))]
  phone.enroll()
  let live = try #require(phone.apns.live)
  #expect((live != inherited) == rotates)
  #expect(phone.proven == [PushDeliveryState.digest(live)] && phone.delivery.permitsPresentation)
}

@Test(arguments: [true, false]) func leavingBeforeProofRetiresTheTokenAndTheNextVisitSettles(rotates: Bool) throws {
  var phone = EnrollingPhone(rotatesOnUnregister: rotates)
  _ = phone.delivery.prepare(generation: phone.session, verified: [])
  phone.apns.unregister()
  let quarantined = phone.delivery.receive(phone.apns.register())
  let retired = phone.delivery.enteredBackground()
  #expect(!quarantined && retired && phone.delivery.token == nil)
  phone.apns.unregister()
  phone.enroll()
  let live = try #require(phone.apns.live)
  #expect(phone.proven == [PushDeliveryState.digest(live)] && phone.delivery.permitsPresentation)
}

@Test func leavingWhileTheFirstTokenIsOnItsWayStillUnregisters() {
  var delivery = PushDeliveryState()
  _ = delivery.prepare(generation: UUID(), verified: [])
  let retired = delivery.enteredBackground()
  #expect(retired)
}

@Test func aRepeatedCallbackBeforeProofKeepsTheToken() {
  var delivery = PushDeliveryState()
  let session = UUID(), native = Data([1])
  _ = delivery.prepare(generation: session, verified: [])
  _ = delivery.receive(native)
  let repeatRetired = delivery.receive(native)
  #expect(!repeatRetired && delivery.token == native && !delivery.permitsPresentation)
  _ = delivery.confirm(native, generation: session)
  #expect(delivery.permitsPresentation)
}

@Test func leavingWhileALiveProofIsCheckedKeepsTheToken() {
  var delivery = PushDeliveryState()
  let native = Data([10]), session = UUID()
  _ = delivery.prepare(generation: session, verified: [PushDeliveryState.digest(native)], alreadyRegistered: true)
  let retiredDuringCheck = delivery.enteredBackground()
  _ = delivery.receive(native)
  let retiredAfterCheck = delivery.enteredBackground()
  #expect(!retiredDuringCheck && !retiredAfterCheck && delivery.permitsPresentation)
}

@Test func theNextAccountNeverKeepsThePreviousAccountsToken() throws {
  var phone = EnrollingPhone(rotatesOnUnregister: true)
  let previous = phone.apns.register()
  phone.proven = [PushDeliveryState.digest(previous)]
  phone.enroll()
  #expect(phone.apns.live == previous)
  phone.session = UUID()
  phone.proven = []
  #expect(!phone.delivery.defersEnrollment(for: phone.session))
  phone.enroll()
  #expect(phone.apns.live != previous)
}
