import ConvexMobile
import Foundation
import Synchronization
@testable import ShelvrInbox
import Testing
@testable import ShelvrKit

@MainActor private final class RecordingShareSaver: ShareSaver {
  var userID: String? = "first"
  let photoClient = RecordingPhotoMutations()
  var sentLinks: [String] = []
  var linkSessions: [String?] = []
  var sentNotes: [String] = []
  var noteSources: [SaveSource] = []
  var sentPlaces: [String] = []
  var refuseLink = false
  var refusalCode = "pro_required"
  var onLink: (() throws -> Void)?
  var onUpload: (() async -> Void)?

  func saveLink(_ url: String, operationID: String, source: SaveSource, analyticsSessionID: String?, checkpoint: () throws -> Void) throws -> String {
    try checkpoint()
    try onLink?()
    if refuseLink { throw ClientError.ConvexError(data: #"{"code":"\#(refusalCode)"}"#) }
    #expect(source == .shareExtension)
    sentLinks.append(url)
    linkSessions.append(analyticsSessionID)
    return operationID
  }

  func saveNote(_ text: String, operationID: String, source: SaveSource, analyticsSessionID: String?, checkpoint: () throws -> Void) throws {
    try checkpoint()
    sentNotes.append(operationID + ":" + text)
    noteSources.append(source)
  }

  func savePlace(_ place: PickedPlace, operationID: String, source: SaveSource?, checkpoint: () throws -> Void) throws {
    try checkpoint()
    sentPlaces.append("\(operationID):\(place.name):\(source?.rawValue ?? "")")
  }

  func savePhoto(_ photo: ImportPhoto, operationID: String, source: SaveSource, analyticsSessionID: String?, checkpoint: () throws -> Void) async throws -> String {
    try await photo.save(using: photoClient, operationID: operationID, source: source,
      analyticsSessionID: analyticsSessionID, checkpoint: checkpoint) { request, _ in
      await self.onUpload?()
      let url = try #require(request.url)
      let response = try #require(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
      return (Data(#"{"storageId":"uploaded"}"#.utf8), response)
    }
  }
}

private final class RecordingPhotoMutations: PhotoMutationClient {
  private let calls = Mutex<[String]>([])
  var recorded: [String] { calls.withLock { $0 } }

  func mutation<T: Decodable>(_ name: String, with args: [String: ConvexEncodable?]?) async throws -> T {
    calls.withLock { $0.append(name) }
    #expect(name == "items:beginImageImport")
    return try JSONDecoder().decode(T.self, from: Data(#"{"kind":"upload","uploadUrl":"https://example.com/photo"}"#.utf8))
  }
}

@MainActor @Test func signedOutTextShareSavesExactlyOnceAsAShareExtensionNote() async throws {
  try await withShareInbox { inbox in
    try inbox.activate(nil)
    let note = try #require(ShareAttachment.payloads([.caption(" Café près du parc \n")]).first)
    let stage = try inbox.stage(owner: nil)
    try inbox.publish([note], in: stage)

    let saver = RecordingShareSaver()
    saver.userID = "next"
    let processor = ShareInboxProcessor(inbox: inbox, saver: saver)
    try processor.updateOwner()
    #expect(try await processor.drain(owner: "next") == nil)
    #expect(try await processor.drain(owner: "next") == nil)
    #expect(saver.sentNotes == ["\(note.operationID):Café près du parc"])
    #expect(saver.noteSources == [.shareExtension])
    #expect(saver.sentLinks.isEmpty)
  }
}

@MainActor @Test func pickedPlacesFromTheShareSheetAndSiriSaveAsPlacesNotNotes() async throws {
  try await withShareInbox { inbox in
    try inbox.activate("first")
    let place = PickedPlace(name: "Tartine", city: "San Francisco", address: "600 Guerrero St", lat: 37.76, lng: -122.42,
      category: "Bakery")
    let shared = try place.payload(operationID: "place:a")
    let spoken = try place.payload(operationID: "place:b", siri: true)
    let stage = try inbox.stage(owner: "first")
    try inbox.publish([shared, spoken], in: stage)
    let saver = RecordingShareSaver()
    let processor = ShareInboxProcessor(inbox: inbox, saver: saver)
    var siriCalls = 0
    #expect(try await processor.drain(owner: "first", deliverSiri: { _, _, _ in siriCalls += 1 }) == nil)
    #expect(saver.sentPlaces.sorted() == ["place:a:Tartine:share_extension", "place:b:Tartine:siri"])
    #expect(saver.sentNotes.isEmpty)
    #expect(siriCalls == 0)
  }
}

@MainActor @Test func aShareQueuedBeforeSignOutIsSavedWhenTheSameAccountSignsBackIn() async throws {
  try await withShareInbox { inbox in
    let stage = try inbox.stage(owner: "first")
    let link = InboxPayload(kind: .link, value: "https://example.com/reel")
    try inbox.publish([link], in: stage)

    let saver = RecordingShareSaver()
    let processor = ShareInboxProcessor(inbox: inbox, saver: saver)
    saver.userID = nil
    try processor.updateOwner()
    saver.userID = "first"
    #expect(try await processor.drain(owner: "first") == nil)
    #expect(saver.sentLinks == [link.value])
  }
}

@MainActor @Test func aShareQueuedBeforeSignOutNeverReachesTheNextAccount() async throws {
  try await withShareInbox { inbox in
    let stage = try inbox.stage(owner: "first")
    try inbox.publish([InboxPayload(kind: .link, value: "https://example.com/reel")], in: stage)

    let saver = RecordingShareSaver()
    let processor = ShareInboxProcessor(inbox: inbox, saver: saver)
    saver.userID = nil
    try processor.updateOwner()
    saver.userID = "second"
    #expect(try await processor.drain(owner: "second") == nil)
    #expect(saver.sentLinks.isEmpty)
    #expect(try inbox.batches().isEmpty)
  }
}

@MainActor @Test func aDrainFinishesAnInterruptedClaimBeforePruningTheInbox() async throws {
  try await withShareInbox { inbox in
    try inbox.activate(nil)
    let stage = try inbox.stage(owner: nil)
    let link = InboxPayload(kind: .link, value: "https://example.com/deferred")
    try inbox.publish([link], in: stage)
    try Data("first".utf8).write(to: inbox.directory.appending(path: "owner"))

    let saver = RecordingShareSaver()
    let processor = ShareInboxProcessor(inbox: inbox, saver: saver)
    #expect(try await processor.drain(owner: "first") == nil)
    #expect(saver.sentLinks == [link.value])
  }
}

@MainActor @Test func cancellationAtPhotoStartKeepsTheShareQueuedWithoutUploading() async throws {
  try await withShareInbox { inbox in
    try queuePhoto(in: inbox)
    let saver = RecordingShareSaver()
    let processor = ShareInboxProcessor(inbox: inbox, saver: saver)
    let drain = Task {
      try await processor.drain(owner: "first", observe: { event in
        if case .started = event { withUnsafeCurrentTask { $0?.cancel() } }
      })
    }
    await #expect(throws: CancellationError.self) { _ = try await drain.value }
    #expect(saver.photoClient.recorded.isEmpty)
    #expect(try inbox.batches().count == 1)
  }
}

@MainActor @Test func accountSwitchDuringUploadStopsBeforeAttachAndKeepsTheManifest() async throws {
  try await withShareInbox { inbox in
    try queuePhoto(in: inbox)
    let saver = RecordingShareSaver()
    saver.onUpload = { [weak saver] in saver?.userID = "second" }
    let processor = ShareInboxProcessor(inbox: inbox, saver: saver)
    await #expect(throws: ShareInboxError.ownerChanged) { _ = try await processor.drain(owner: "first") }
    #expect(saver.photoClient.recorded == ["items:beginImageImport"])
    let batch = try #require(inbox.batches().first)
    #expect(try inbox.manifests(in: batch).count == 1)
  }
}

@MainActor @Test func processorOnlySendsCurrentOwnerSharesAndUsesLinkFailureCopy() async throws {
  try await withShareInbox { inbox in
    try inbox.activate("second")
    let otherStage = try inbox.stage(owner: "second")
    try inbox.publish([InboxPayload(kind: .link, value: "https://example.com/other")], in: otherStage)
    try inbox.activate("first")
    let stage = try inbox.stage(owner: "first")
    let link = InboxPayload(kind: .link, value: "https://example.com/first")
    try inbox.publish([link], in: stage)

    let saver = RecordingShareSaver()
    let processor = ShareInboxProcessor(inbox: inbox, saver: saver)
    saver.refuseLink = true
    var events: [ShareInboxProcessor.Event] = []
    let refusal = try #require(await processor.drain(owner: "first", observe: { events.append($0) }))
    #expect(refusal.copyKey == "freePlan.leftBody")
    #expect(refusal.requiresPro)
    #expect(!refusal.canRetry)
    let delivery = try #require(refusal.share).delivery.get()
    #expect(delivery.operationID == link.operationID)
    let attempt = ShareInboxProcessor.Attempt(delivery)
    #expect(events == [.started(attempt), .failed(attempt, .proRequired)])
    #expect(attempt.kind == "link" && attempt.source == .shareExtension)

    saver.refuseLink = false
    events = []
    #expect(try await processor.drain(owner: "first", analyticsSessionID: "fixture", observe: { events.append($0) }) == nil)
    #expect(events == [.started(attempt), .linkShared(operationID: link.operationID, itemID: link.operationID),
      .saved(count: 1)])
    #expect(saver.sentLinks == [link.value])
    #expect(saver.linkSessions == ["fixture"])
    #expect(try inbox.batches().isEmpty)
  }
}

@MainActor @Test func simultaneousBackendSignInsOnlyReachTheTransportOnce() async throws {
  let gate = Gate()
  let transport = FakeTransport([.respond(SignInResponse())], gate: gate)
  let session = AuthSession(transport: transport, vault: MemoryVault())
  let backend = try offlineBackend(session)
  await backend.start()
  #expect(backend.status == .signedOut)

  let first = Task { try await backend.signIn(.anonymous) }
  defer { gate.open() }
  try await eventually { @Sendable in transport.requests.count == 1 }
  await #expect(throws: AuthSessionError.signInRefused) { try await backend.signIn(.anonymous) }
  #expect(transport.requests.count == 1)
  gate.open()
  await #expect(throws: AuthSessionError.signInRefused) { try await first.value }
  #expect(backend.userID == nil)
}

@MainActor @Test func markerChangesBeforeASuspendedUploadCanFinish() async throws {
  try await withShareInbox { inbox in
    try queuePhoto(in: inbox)
    let saver = RecordingShareSaver()
    let entered = Gate(), release = Gate()
    saver.onUpload = { entered.open(); await release.wait() }
    let processor = ShareInboxProcessor(inbox: inbox, saver: saver)
    let firstDrain = Task { try await processor.drain(owner: "first") }
    defer { release.open() }

    await entered.wait()
    saver.userID = nil
    try processor.updateOwner()
    #expect(inbox.activeOwner == nil)
    saver.userID = "second"
    try processor.updateOwner()
    #expect(inbox.activeOwner == "second")
    let secondStage = try inbox.stage(owner: "second")
    let link = InboxPayload(kind: .link, value: "https://example.com/second")
    try inbox.publish([link], in: secondStage)

    release.open()
    await #expect(throws: ShareInboxError.ownerChanged) { _ = try await firstDrain.value }
    #expect(saver.photoClient.recorded == ["items:beginImageImport"])
    #expect(try await processor.drain(owner: "second") == nil)
    #expect(saver.sentLinks == [link.value])
    #expect(try inbox.batches().isEmpty)
  }
}

private func queuePhoto(in inbox: ShareInbox) throws {
  let stage = try inbox.stage(owner: "first")
  let image = inbox.newImage(in: stage)
  let png = try #require(Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9XEAAAAASUVORK5CYII="))
  try png.write(to: image.file)
  try inbox.publish([image.payload], in: stage)
}

@MainActor @Test func aDrainRetriesActivationAfterTheOwnerMarkerWriteRecovers() async throws {
  try await withShareInbox { inbox in
    let stage = try inbox.stage(owner: "first")
    let link = InboxPayload(kind: .link, value: "https://example.com/retry-owner")
    try inbox.publish([link], in: stage)

    let saver = RecordingShareSaver()
    let processor = ShareInboxProcessor(inbox: inbox, saver: saver)
    let marker = inbox.directory.appending(path: "owner")
    try FileManager.default.removeItem(at: marker)
    try FileManager.default.createDirectory(at: marker, withIntermediateDirectories: false)
    #expect(throws: (any Error).self) { try processor.updateOwner() }
    try FileManager.default.removeItem(at: marker)
    #expect(inbox.activeOwner == nil)

    #expect(try await processor.drain(owner: "first") == nil)
    #expect(inbox.activeOwner == "first")
    #expect(saver.sentLinks == [link.value])
  }
}

@MainActor @Test func typedInboxKeepsTheOperationIDOfAQueuedSiriNote() async throws {
  try await withShareInbox { inbox in
    let stage = try inbox.stage(owner: "first")
    try inbox.publish([InboxPayload(kind: .note, value: "coffee", operationID: "siri:fixture", siri: true)], in: stage)
    let saver = RecordingShareSaver()
    let processor = ShareInboxProcessor(inbox: inbox, saver: saver)

    #expect(try await processor.drain(owner: "first") == nil)
    #expect(saver.sentNotes == ["siri:fixture:coffee"])
    #expect(try inbox.batches().isEmpty)
  }
}


@MainActor @Test func aQueuedSiriNoteThatNeedsProUsesTheGeneralSaveAllowanceCopy() async throws {
  try await withShareInbox { inbox in
    let stage = try inbox.stage(owner: "first")
    let note = InboxPayload(kind: .note, value: String(repeating: "a", count: 20_001), siri: true)
    try inbox.publish([note], in: stage)
    let processor = ShareInboxProcessor(inbox: inbox, saver: RecordingShareSaver())
    let failure = try #require(await processor.drain(owner: "first", deliverSiri: { _, _, _ in
      throw SaveFailure.proRequired
    }))
    #expect(failure.copyKey == "freePlan.leftBody")
    #expect(!failure.canRecoverNote)
    #expect(try failure.share?.delivery.get().operationID == note.operationID)
  }
}

@MainActor @Test func eachSavedShareBatchReportsItsOwnCount() async throws {
  try await withShareInbox { inbox in
    try inbox.activate("first")
    let one = try inbox.stage(owner: "first")
    try inbox.publish([InboxPayload(kind: .link, value: "https://example.com/a"),
      InboxPayload(kind: .note, value: "note")], in: one)
    let two = try inbox.stage(owner: "first")
    try inbox.publish([InboxPayload(kind: .link, value: "https://example.com/b")], in: two)
    let processor = ShareInboxProcessor(inbox: inbox, saver: RecordingShareSaver())
    var counts: [Int] = []
    _ = try await processor.drain(owner: "first", observe: { if case .saved(let count) = $0 { counts.append(count) } })
    #expect(counts.sorted() == [1, 2])
  }
}

@MainActor @Test func onlyLinkSharesReportTheirSave() async throws {
  try await withShareInbox { inbox in
    try inbox.activate("first")
    let stage = try inbox.stage(owner: "first")
    let link = InboxPayload(kind: .link, value: "https://example.com/a")
    try inbox.publish([link, InboxPayload(kind: .note, value: "note")], in: stage)
    var shared: [ShareInboxProcessor.Event] = []
    _ = try await ShareInboxProcessor(inbox: inbox, saver: RecordingShareSaver()).drain(owner: "first", observe: {
      if case .linkShared = $0 { shared.append($0) }
    })
    #expect(shared == [.linkShared(operationID: link.operationID, itemID: link.operationID)])
  }
}

@MainActor @Test func confirmedShareReportsOnceWithoutResubmission() async throws {
  try await withShareInbox { inbox in
    let stage = try inbox.stage(owner: "first")
    let link = InboxPayload(kind: .link, value: "https://example.com/confirmed")
    try inbox.publish([link], in: stage)
    try inbox.acknowledgeLink(link, stagedAt: stage, owner: "first")
    let saver = RecordingShareSaver()
    let processor = ShareInboxProcessor(inbox: inbox, saver: saver)
    var events: [ShareInboxProcessor.Event] = []
    for _ in 0..<2 {
      _ = try await processor.drain(owner: "first", observe: { events.append($0) })
    }
    #expect(saver.sentLinks.isEmpty)
    #expect(events.count == 3)
    #expect(events.contains(.linkShared(operationID: link.operationID, itemID: nil)))
    guard case .started(let attempt) = events.first else { Issue.record("Missing attempt"); return }
    #expect(attempt.operationID == link.operationID)
    #expect(events.last == .saved(count: 1))
    #expect(try inbox.batches().isEmpty)
  }
}

@MainActor @Test func confirmationDuringDeliveryKeepsTheDrainRunning() async throws {
  try await withShareInbox { inbox in
    var stages: [String: URL] = [:]
    for _ in 0..<2 {
      let stage = try inbox.stage(owner: "first")
      let link = InboxPayload(kind: .link, value: "https://example.com")
      stages[link.operationID] = stage
      try inbox.publish([link], in: stage)
    }
    let result = try await inbox.drain(owner: "first") { delivery in
      let pending = stages.removeValue(forKey: delivery.operationID)
      let stage = try #require(pending)
      let link = InboxPayload(kind: .link, value: "https://example.com", operationID: delivery.operationID)
      try inbox.acknowledgeLink(link, stagedAt: stage, owner: "first")
    }
    #expect(result == nil)
    #expect(stages.isEmpty)
  }
}

@MainActor @Test func extensionConfirmationWinsOverAnAppTimeout() async throws {
  try await withShareInbox { inbox in
    let stage = try inbox.stage(owner: "first")
    let link = InboxPayload(kind: .link, value: "https://example.com/timeout")
    try inbox.publish([link], in: stage)
    let saver = RecordingShareSaver()
    saver.onLink = {
      try inbox.acknowledgeLink(link, stagedAt: stage, owner: "first")
      throw URLError(.timedOut)
    }
    var events: [ShareInboxProcessor.Event] = []
    let result = try await ShareInboxProcessor(inbox: inbox, saver: saver)
      .drain(owner: "first", observe: { events.append($0) })
    #expect(result == nil)
    #expect(events.count == 3)
    #expect(events.contains(.linkShared(operationID: link.operationID, itemID: nil)))
    #expect(events.last == .saved(count: 1))
    #expect(try inbox.batches().isEmpty)
  }
}

@MainActor @Test func savedLinksAreReportedInShareOrderEvenWhenAnotherShareFails() async throws {
  try await withShareInbox { inbox in
    for name in ["one", "two", "three"] {
      try inbox.publish([InboxPayload(kind: .link, value: "https://example.com/" + name)], in: inbox.stage(owner: "first"))
    }
    var shareOrder: [String] = []
    for (offset, batch) in try inbox.batches().sorted(by: { $0.lastPathComponent > $1.lastPathComponent }).enumerated() {
      try FileManager.default.setAttributes([.creationDate: Date(timeIntervalSince1970: 1_000_000 + Double(offset))], ofItemAtPath: batch.path)
      let manifest = try #require(inbox.manifests(in: batch).first)
      shareOrder.append(try JSONDecoder().decode(InboxPayload.self, from: Data(contentsOf: manifest)).operationID)
    }
    let saver = RecordingShareSaver()
    var calls = 0
    saver.onLink = {
      calls += 1
      if calls == 2 { throw URLError(.notConnectedToInternet) }
    }
    var reported: [String] = []
    let failure = try await ShareInboxProcessor(inbox: inbox, saver: saver).drain(owner: "first", observe: {
      if case let .linkShared(operationID, _) = $0 { reported.append(operationID) }
    })
    #expect(failure != nil)
    #expect(reported == [shareOrder[0], shareOrder[2]])
  }
}

@MainActor @Test func onlyARefusalThatCanSucceedLaterOffersTryAgain() async throws {
  try await withShareInbox { inbox in
    try inbox.activate("first")
    let stage = try inbox.stage(owner: "first")
    try inbox.publish([InboxPayload(kind: .link, value: "https://example.com/first")], in: stage)
    let saver = RecordingShareSaver()
    let processor = ShareInboxProcessor(inbox: inbox, saver: saver)
    saver.refuseLink = true
    for (code, retry) in [("image_too_large", false), ("image_empty", false), ("photo_limit", false), ("boom", true)] {
      saver.refusalCode = code
      let refusal = try #require(await processor.drain(owner: "first", observe: { _ in }))
      #expect(refusal.canRetry == retry, "\(code)")
      #expect(!refusal.requiresPro)
    }
  }
}

@MainActor @Test func aHeldRefusalWaitsQuietlyUntilItCanSave() async throws {
  try await withShareInbox { inbox in
    try inbox.activate("first")
    let one = InboxPayload(kind: .link, value: "https://example.com/one")
    try inbox.publish([one], in: inbox.stage(owner: "first"))
    let saver = RecordingShareSaver()
    let processor = ShareInboxProcessor(inbox: inbox, saver: saver)
    saver.refuseLink = true
    #expect(try await processor.drain(owner: "first")?.requiresPro == true)

    try inbox.hold(one.operationID, owner: "first")
    var events: [ShareInboxProcessor.Event] = []
    #expect(try await processor.drain(owner: "first", observe: { events.append($0) }) == nil)
    #expect(events == [.held(operationID: one.operationID)])
    #expect(try inbox.batches().count == 1)

    let two = InboxPayload(kind: .link, value: "https://example.com/two")
    try inbox.publish([two], in: inbox.stage(owner: "first"))
    let fresh = try #require(await processor.drain(owner: "first"))
    #expect(fresh.operationID == two.operationID)

    saver.refusalCode = "boom"
    try fresh.share?.discard()
    #expect(try await processor.drain(owner: "first")?.canRetry == true)

    saver.refuseLink = false
    events = []
    #expect(try await processor.drain(owner: "first", observe: { events.append($0) }) == nil)
    #expect(events == [.linkShared(operationID: one.operationID, itemID: one.operationID), .saved(count: 1)])
    #expect(saver.sentLinks == [one.value])
    #expect(try inbox.batches().isEmpty)
  }
}

@MainActor @Test func everyRefusedShareIsAskedAboutOnce() async throws {
  try await withShareInbox { inbox in
    try inbox.activate("first")
    let links = ["one", "two", "three"].map { InboxPayload(kind: .link, value: "https://example.com/" + $0) }
    try inbox.publish(Array(links[...1]), in: inbox.stage(owner: "first"))
    let saver = RecordingShareSaver()
    let processor = ShareInboxProcessor(inbox: inbox, saver: saver)
    saver.refuseLink = true

    let first = try #require(await processor.drain(owner: "first"))
    #expect(first.operationID == links[0].operationID)
    try inbox.hold(links[0].operationID, owner: "first")

    let second = try #require(await processor.drain(owner: "first"))
    #expect(second.operationID == links[1].operationID)
    try inbox.publish([links[2]], in: inbox.stage(owner: "first"))
    try second.share?.discard()

    let third = try #require(await processor.drain(owner: "first"))
    #expect(third.operationID == links[2].operationID)
    #expect(throws: ShareInboxError.ownerChanged) { try inbox.hold(links[2].operationID, owner: "second") }
    try inbox.hold(links[2].operationID, owner: "first")

    #expect(try await processor.drain(owner: "first") == nil)
    #expect(try inbox.batches().count == 2)
  }
}
