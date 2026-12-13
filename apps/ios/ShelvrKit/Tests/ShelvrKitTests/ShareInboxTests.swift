import Foundation
import Testing
import UniformTypeIdentifiers
@testable import ShelvrInbox

@MainActor
func withShareInbox(_ run: (ShareInbox) async throws -> Void) async throws {
  let inbox = ShareInbox(directory: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString))
  defer { try? FileManager.default.removeItem(at: inbox.directory) }
  try inbox.activate("first")
  try await run(inbox)
}

@MainActor @Test func onlyPublishesCompleteBatchesAndKeepsRetryIdentifiers() async throws {
  try await withShareInbox { inbox in
    let stage = try inbox.stage(owner: "first")
    let share = InboxPayload(kind: .link, value: "https://example.com")
    #expect(try inbox.batches().isEmpty)
    try inbox.publish([share], in: stage)
    let ready = try #require(inbox.batches().first)
    let file = try #require(inbox.manifests(in: ready).first)
    #expect(try JSONDecoder().decode(InboxPayload.self, from: Data(contentsOf: file)).operationID == share.operationID)
    try inbox.activate("second")
    try inbox.prune(keeping: "second")
    #expect(try inbox.batches().isEmpty)
  }
}

@MainActor @Test func changingAccountsWhileSharingCannotPublishToTheNewAccount() async throws {
  try await withShareInbox { inbox in
    let stage = try inbox.stage(owner: "first")
    try inbox.activate(nil)
    try inbox.activate("second")
    #expect(throws: ShareInboxError.ownerChanged) {
      try inbox.publish([InboxPayload(kind: .link, value: "https://example.com")], in: stage)
    }
    #expect(try inbox.batches().isEmpty)
  }
}

@MainActor @Test func pruningKeepsAnExtensionThatHasJustCreatedItsStagingDirectory() async throws {
  try await withShareInbox { inbox in
    let stage = inbox.directory.appending(path: "unowned.staging")
    try FileManager.default.createDirectory(at: stage, withIntermediateDirectories: false)
    try inbox.prune(keeping: "first")
    #expect(FileManager.default.fileExists(atPath: stage.path))
  }
}

@MainActor @Test func sharesQueuedBeforeSignInArePrivateToTheFirstAccountAndOutliveSignOut() async throws {
  try await withShareInbox { inbox in
    let old = try inbox.stage(owner: "first")
    try inbox.publish([InboxPayload(kind: .link, value: "https://example.com/previous")], in: old)
    try inbox.activate(nil)
    #expect(try inbox.batches().count == 1)

    let stage = try inbox.stage(owner: nil)
    let incoming = InboxPayload(kind: .link, value: "https://example.com/pending")
    try inbox.publish([incoming], in: stage)
    try inbox.activate(nil)
    #expect(try inbox.batches().count == 2)

    try inbox.activate("second")
    let failure = try #require(await inbox.drain(owner: "second") { delivery in
      #expect(delivery.operationID == incoming.operationID)
      throw CocoaError(.fileReadNoPermission)
    })
    try inbox.activate(nil)
    try inbox.activate("third")
    #expect(throws: ShareInboxError.ownerChanged) { try failure.share.discard() }
    try inbox.prune(keeping: "third")
    #expect(try inbox.batches().isEmpty)
  }
}

@MainActor @Test func discardingAllRemovesEveryQueuedShareAndTheOwner() async throws {
  try await withShareInbox { inbox in
    let stage = try inbox.stage(owner: "first")
    try inbox.publish([InboxPayload(kind: .link, value: "https://example.com/reel")], in: stage)
    let unfinished = try inbox.stage(owner: "first")
    try inbox.discardAll()
    #expect(try inbox.batches().isEmpty)
    #expect(!FileManager.default.fileExists(atPath: unfinished.path))
    #expect(inbox.activeOwner == nil)
  }
}

@MainActor @Test func discardingAllKeepsGoingPastAShareItCannotRemove() async throws {
  try await withShareInbox { inbox in
    for value in ["https://example.com/stuck", "https://example.com/other"] {
      let stage = try inbox.stage(owner: "first")
      try inbox.publish([InboxPayload(kind: .link, value: value)], in: stage)
    }
    let stuck = try #require(inbox.batches().first)
    try FileManager.default.setAttributes([.posixPermissions: 0o500], ofItemAtPath: stuck.path)
    defer { try? FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: stuck.path) }
    #expect(throws: (any Error).self) { try inbox.discardAll() }
    #expect(try inbox.batches() == [stuck])
    #expect(inbox.activeOwner == nil)
  }
}

private func backdate(_ url: URL, days: Double) throws {
  try FileManager.default.setAttributes([.creationDate: Date().addingTimeInterval(-days * 86_400)], ofItemAtPath: url.path)
}

private func queuedLinks(_ inbox: ShareInbox) throws -> Set<String> {
  Set(try inbox.batches().compactMap { try inbox.manifests(in: $0).first }
    .map { try JSONDecoder().decode(InboxPayload.self, from: Data(contentsOf: $0)).value })
}

@MainActor @Test func accountSharesExpireThirtyDaysAfterSignOutNotAfterTheyWereMade() async throws {
  try await withShareInbox { inbox in
    let stage = try inbox.stage(owner: "first")
    try inbox.publish([InboxPayload(kind: .link, value: "https://example.com/account")], in: stage)
    try backdate(try #require(inbox.batches().first), days: 60)
    try inbox.activate(nil)
    #expect(try queuedLinks(inbox) == ["https://example.com/account"])

    let unsigned = try inbox.stage(owner: nil)
    try inbox.publish([InboxPayload(kind: .link, value: "https://example.com/unsigned")], in: unsigned)
    try backdate(inbox.directory.appending(path: "signed-out"), days: 31)
    try inbox.activate(nil)
    #expect(try queuedLinks(inbox) == ["https://example.com/unsigned"])
  }
}

@MainActor @Test func signingBackInRestartsTheSignedOutClock() async throws {
  try await withShareInbox { inbox in
    let stage = try inbox.stage(owner: "first")
    try inbox.publish([InboxPayload(kind: .link, value: "https://example.com/account")], in: stage)
    try inbox.activate(nil)
    try backdate(inbox.directory.appending(path: "signed-out"), days: 31)
    try inbox.activate("first")
    try inbox.activate(nil)
    #expect(try queuedLinks(inbox) == ["https://example.com/account"])
  }
}

@MainActor @Test func aSignedOutInboxRemovesAbandonedStaging() async throws {
  try await withShareInbox { inbox in
    let abandoned = try inbox.stage(owner: "first")
    try backdate(abandoned, days: 2)
    let fresh = try inbox.stage(owner: "first")
    try inbox.activate(nil)
    #expect(!FileManager.default.fileExists(atPath: abandoned.path))
    #expect(FileManager.default.fileExists(atPath: fresh.path))
  }
}

@MainActor @Test func unsignedStagingCannotPublishAfterAnInterveningAccountSession() async throws {
  try await withShareInbox { inbox in
    try inbox.activate(nil)
    let stage = try inbox.stage(owner: nil)
    try inbox.activate("second")
    try inbox.activate(nil)
    #expect(throws: ShareInboxError.ownerChanged) {
      try inbox.publish([InboxPayload(kind: .link, value: "https://example.com")], in: stage)
    }
    #expect(try inbox.batches().isEmpty)
  }
}

@MainActor @Test func activationExcludesAnExistingDirectoryFromBackupAndPublishesItsOwner() async throws {
  try await withShareInbox { inbox in
    try inbox.activate(nil)
    let directoryPath = inbox.directory.path
    var directory = URL(filePath: directoryPath, directoryHint: .isDirectory)
    var values = URLResourceValues()
    values.isExcludedFromBackup = false
    try directory.setResourceValues(values)
    @Sendable func backupExcluded() -> Bool? {
      let fresh = URL(filePath: directoryPath, directoryHint: .isDirectory)
      return try? fresh.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup
    }
    try await eventually { @Sendable in backupExcluded() == false }
    try inbox.activate("second")
    try await eventually { @Sendable in backupExcluded() == true }
    #expect(inbox.activeOwner == "second")
  }
}

@MainActor @Test func preservesTheOrderOfDoubleDigitAttachmentIndexes() async throws {
  try await withShareInbox { inbox in
    let stage = try inbox.stage(owner: "first")
    let shares = (0..<12).map { InboxPayload(kind: .link, value: "https://example.com/\($0)") }
    try inbox.publish(shares, in: stage)
    var received: [String] = []
    let refusal = try await inbox.drain(owner: "first") { received.append($0.operationID) }
    #expect(refusal == nil)
    #expect(received == shares.map(\.operationID))
    #expect(try inbox.batches().isEmpty)
  }
}

@Test func aURLAndItsCaptionInOneShareCreateOneLinkOperation() throws {
  let first = InboxPayload(kind: .link, value: "https://example.com/reel!")
  let incoming = ShareAttachment.payloads([.payload(first), .caption("Watch https://example.com/reel!"),
    .caption("Another: https://example.com/reel-other")])
  #expect(incoming.count == 2)
  #expect(incoming.first?.operationID == first.operationID)
}

@Test func aPlainCaptionInALinkShareDoesNotCreateAnExtraNote() {
  let link = InboxPayload(kind: .link, value: "https://example.com/reel")
  let result = ShareAttachment.payloads([.caption("Check this out"), .payload(link), .caption(" \n ")])
  #expect(result.map(\.operationID) == [link.operationID])
}

@Test func captionKeepsItsLongerExplicitURLAndUnsupportedURLAllowsImageFallback() {
  let shorter = "https://example.com/reel"
  let longer = shorter + "!"
  let result = ShareAttachment.payloads([.caption("Watch " + longer),
    .payload(InboxPayload(kind: .link, value: shorter)), .payload(InboxPayload(kind: .link, value: longer))])
  #expect(result.map(\.value) == [longer, shorter])
  #expect(ShareAttachment.webLink("file:///fixture.png") == nil)
}

@Test func aCaptionKeepsItsFirstLinkEvenWhenAnExplicitLinkOccursLater() {
  let other = "https://example.com/a"
  let explicit = InboxPayload(kind: .link, value: "https://example.com/b")
  let results = ShareAttachment.payloads([.caption("Watch \(other)! Then \(explicit.value)."), .payload(explicit)])
  #expect(results.map(\.value) == [other, explicit.value])
}

@Test func captionOnlySharesStillFindWebLinksWithoutAScheme() throws {
  for host in ["www.apple.com", "apple.com"] {
    let caption = "Try \(host)/maps!"
    let share = try #require(ShareAttachment.payloads([.caption(caption)]).first)
    let url = try #require(URL(string: share.value))
    #expect(url.host == host)
    #expect(url.path == "/maps")
  }
}

@MainActor @Test func usesTheImageWhenAProvidersURLRepresentationThrows() async throws {
  var attempted: [String] = []
  let value = try await ShareAttachment.firstAvailable(["url", "image"]) { type in
    attempted.append(type)
    if type == "url" { throw CocoaError(.fileReadCorruptFile) }
    return .payload(InboxPayload(kind: .image, value: "fixture.png"))
  }
  #expect(attempted == ["url", "image"])
  if case let .payload(payload) = value { #expect(payload.kind == .image) }
  else { Issue.record("Expected the image representation") }
}

@MainActor @Test func aRefusedPhotoDoesNotBlockAnotherShareAndCannotBeDiscardedByAnotherAccount() async throws {
  try await withShareInbox { inbox in
    let stage = try inbox.stage(owner: "first")
    let image = inbox.newImage(in: stage).payload
    let link = InboxPayload(kind: .link, value: "https://example.com")
    try inbox.publish([image, link], in: stage)
    let batch = try #require(inbox.batches().first)
    let original = try inbox.manifests(in: batch)
    var attempted: [String] = []
    let failure = try #require(await inbox.drain(owner: "first") { delivery in
      attempted.append(delivery.operationID)
      if case .image = delivery.content { throw CocoaError(.fileReadNoPermission) }
    })
    #expect(attempted == [image.operationID, link.operationID])
    #expect(try failure.share.delivery.get().operationID == image.operationID)
    #expect(try inbox.manifests(in: batch) == [original[0]])
    try inbox.activate("second")
    #expect(throws: ShareInboxError.ownerChanged) { try failure.share.discard() }
    #expect(try inbox.manifests(in: batch) == [original[0]])
  }
}

@MainActor @Test func aCorruptManifestCanStillBeDiscardedByItsOwner() async throws {
  try await withShareInbox { inbox in
    let stage = try inbox.stage(owner: "first")
    try inbox.publish([InboxPayload(kind: .link, value: "https://example.com")], in: stage)
    let batch = try #require(inbox.batches().first)
    let manifest = try #require(inbox.manifests(in: batch).first)
    try Data([0]).write(to: manifest)
    let failure = try #require(await inbox.drain(owner: "first") { _ in Issue.record("Corrupt share should never be sent") })
    try failure.share.discard()
    #expect(try inbox.manifests(in: batch).isEmpty)
  }
}

@MainActor @Test func utf8ItemProviderPlainTextProducesASaveableLink() async throws {
  let text = "Café tip https://example.com/coffee"
  let provider = NSItemProvider(item: Data(text.utf8) as NSData, typeIdentifier: UTType.plainText.identifier)
  let attachment = try #require(await ShareAttachment.loadLink(from: provider, type: .plainText))
  #expect(ShareAttachment.payloads([attachment]).map(\.value) == ["https://example.com/coffee"])
}

@MainActor @Test func malformedUtf8ItemProviderTextIsIgnored() async throws {
  let provider = NSItemProvider(item: Data([0xff]) as NSData, typeIdentifier: UTType.plainText.identifier)
  let attachment = try await ShareAttachment.loadLink(from: provider, type: .plainText)
  #expect(attachment == nil)
}

@MainActor @Test func urlItemProviderRetainsItsExplicitURL() async throws {
  let value = "https://example.com/coffee!"
  let url = try #require(URL(string: value))
  let provider = NSItemProvider(item: url as NSURL, typeIdentifier: UTType.url.identifier)
  let attachment = try #require(await ShareAttachment.loadLink(from: provider, type: .url))
  #expect(ShareAttachment.payloads([attachment]).map(\.value) == [value])
}

@MainActor @Test func discardingAFailedPhotoOnlyRemovesAnUnreferencedImage() async throws {
  try await withShareInbox { inbox in
    let stage = try inbox.stage(owner: "first")
    let image = inbox.newImage(in: stage)
    try Data([42]).write(to: image.file)
    let duplicate = InboxPayload(kind: .image, value: image.payload.value)
    let remaining = InboxPayload(kind: .link, value: "https://example.com/other-failure")
    try inbox.publish([image.payload, duplicate, remaining], in: stage)

    let batch = try #require(inbox.batches().first)
    let photo = batch.appending(path: image.payload.value)
    let first = try #require(await inbox.drain(owner: "first") { _ in throw CocoaError(.fileReadNoPermission) })
    try first.share.discard()
    #expect(FileManager.default.fileExists(atPath: photo.path))

    let second = try #require(await inbox.drain(owner: "first") { _ in throw CocoaError(.fileReadNoPermission) })
    try second.share.discard()
    #expect(!FileManager.default.fileExists(atPath: photo.path))
    #expect(try inbox.manifests(in: batch).count == 1)
  }
}

@MainActor @Test func queuedLinksListOnlyTheActiveOwnersUnsentLinksWithoutASpace() async throws {
  try await withShareInbox { inbox in
    let stage = try inbox.stage(owner: "first")
    let link = InboxPayload(kind: .link, value: "https://www.instagram.com/reel/Da1LtsNRybN/?igsh=abc")
    let note = InboxPayload(kind: .note, value: "fixture")
    let spoken = InboxPayload(kind: .link, value: "https://example.com/spoken", siri: true)
    let filed = InboxPayload(kind: .link, value: "https://example.com/filed", siri: true, spaceID: "space-fixture")
    try inbox.publish([link, note, spoken, filed], in: stage)

    let queued = inbox.queuedLinks(owner: "first")
    #expect(Set(queued.map { $0.link }) == [link.value, spoken.value])
    #expect(Set(queued.map { $0.operationID }) == [link.operationID, spoken.operationID])
    #expect(inbox.queuedLinks(owner: "other").isEmpty)
    _ = try await inbox.drain(owner: "first") { _ in }
    #expect(inbox.queuedLinks(owner: "first").isEmpty)
  }
}

@Test func automaticSharingRequiresOneSocialLink() {
  let reel = InboxPayload(kind: .link, value: "https://www.instagram.com/reel/example/")
  let video = InboxPayload(kind: .link, value: "https://vm.tiktok.com/example/")
  #expect(InboxPayload.socialLink(in: [reel])?.operationID == reel.operationID)
  #expect(InboxPayload.socialLink(in: [video])?.operationID == video.operationID)
  #expect(InboxPayload.socialLink(in: [reel, video]) == nil)
  #expect(InboxPayload.socialLink(in: [.init(kind: .note, value: reel.value)]) == nil)
  #expect(InboxPayload.socialLink(in: [.init(kind: .link, value: "https://nottiktok.com")]) == nil)
  #expect(InboxPayload.socialLink(in: [.init(kind: .link, value: "https://instagram.com.example.org")]) == nil)
}

@MainActor @Test func confirmedLinkOnlyClearsItsOwnPendingBatch() async throws {
  try await withShareInbox { inbox in
    let link = InboxPayload(kind: .link, value: "https://www.instagram.com/reel/example/")
    let other = InboxPayload(kind: .link, value: link.value)
    let stage = try inbox.stage(owner: "first")
    try inbox.publish([link], in: stage)
    try inbox.publish([other], in: inbox.stage(owner: "first"))
    #expect(throws: ShareInboxError.nothingToSave) {
      try inbox.acknowledgeLink(other, stagedAt: stage, owner: "first")
    }
    #expect(throws: ShareInboxError.ownerChanged) {
      try inbox.acknowledgeLink(link, stagedAt: stage, owner: "second")
    }
    try inbox.acknowledgeLink(link, stagedAt: stage, owner: "first")
    #expect(inbox.queuedLinks(owner: "first").map(\.operationID) == [other.operationID])
    var ids: [String] = []
    _ = try await inbox.drain(owner: "first") { if !$0.confirmed { ids.append($0.operationID) } }
    #expect(ids == [other.operationID])
  }
}

@Test func onlySettledPlacesAppearInTheShareSheet() throws {
  func result(_ json: String) throws -> ShareResult {
    try JSONDecoder().decode(ShareResult.self, from: Data(json.utf8))
  }
  #expect(try result(#"{"status":"processing","places":["Park"]}"#).spots.isEmpty)
  #expect(try result(#"{"status":"failed","places":["Park"]}"#).spots.isEmpty)
  #expect(try result(#"{"status":"ready","places":["Park"],"cities":["Lisbon"]}"#).spots.first?.city == "Lisbon")
  let ready = try result(#"{"status":"ready","placePins":[{"name":"Tower","city":"Lisbon"}]}"#)
  #expect(ready.spots.map(\.name) == ["Tower"])
}

@MainActor @Test func shareExtensionSubmitsTheQueuedOperationAndReadsOnlyItsResult() async throws {
  try await withShareInbox { inbox in
    let deployment = try #require(URL(string: "https://example.org"))
    let link = InboxPayload(kind: .link, value: "https://www.tiktok.com/example")
    let client = ShareLinkClient(deployment: deployment, inbox: inbox, owner: "first",
      token: { $0 == "first" ? "fixture" : nil }) { request in
      #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer fixture")
      #expect(request.httpMethod == "POST")
      let url = try #require(request.url)
      let data = try #require(request.httpBody)
      let body = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
      let args = try #require(body["args"] as? [String: String])
      let response = try #require(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
      if url.path == "/api/mutation" {
        #expect(body["path"] as? String == "items:createLinkItem")
        #expect(args == ["operationId": link.operationID, "url": link.value, "saveSource": "share_extension"])
        return (Data(#"{"status":"success","value":"item"}"#.utf8), response)
      }
      #expect(url.path == "/api/query")
      #expect(body["path"] as? String == "items:shareProgress")
      #expect(args == ["id": "item"])
      return (Data(#"{"status":"success","value":{"status":"ready","places":["Park"]}}"#.utf8), response)
    }
    let id = try await client.save(link)
    let item = try await client.result(id)
    #expect(item.spots.first?.name == "Park")
    try inbox.activate("second")
    await #expect(throws: URLError.self) { try await client.result(id) }
  }
}

@Test func spotPreviewPreservesEveryResultAcrossExpansion() throws {
  for count in [0, 1, 3, 4, 10] {
    let names = (1..<(count + 1)).map { "Place \($0)" }
    let data = try JSONSerialization.data(withJSONObject: ["status": "ready", "places": names])
    let result = try JSONDecoder().decode(ShareResult.self, from: data)
    #expect(result.hiddenCount == max(count - 3, 0))
    #expect(result.visibleSpots(expanded: false).map(\.name) == Array(names.prefix(3)))
    #expect(result.visibleSpots(expanded: true).map(\.name) == names)
    #expect(result.spots.count == count)
  }
}

@Test func sharePreviewReplacesSkeletonsAndUsesOnlyTheSettledNamesAtCompletion() throws {
  func decode(_ json: String) throws -> ShareResult {
    try JSONDecoder().decode(ShareResult.self, from: Data(json.utf8))
  }
  let first = try decode(#"{"status":"processing","previewNames":["Park"]}"#)
  #expect(first.spots.map(\.name) == ["Park"])
  #expect(first.skeletonCount == 2)
  let second = try decode(#"{"status":"processing","previewNames":["Park","Cafe"]}"#)
  #expect(second.skeletonCount == 1)
  let done = try decode(#"{"status":"ready","previewNames":["Park","Cafe"],"places":["Park"]}"#)
  #expect(done.spots.map(\.name) == ["Park"])
  #expect(done.skeletonCount == 0)
  let failed = try decode(#"{"status":"failed","previewNames":["Park"]}"#)
  #expect(failed.spots.isEmpty)
  #expect(failed.skeletonCount == 0)
}

@Test func shareSpotCountsFoldSpellingVariantsEvenBeforePinsArrive() throws {
  let names = ["Carette", "Angelina", "Cafe de Floré", "Pink Mamma", "Chez André", "Cafe Marly",
    "Le Train Bleu", "Le Relais de l’Entrecote", "Café de Flore", "Café Marly", "Le Relais de l'Entrecôte"]
  for pins in [[], [["name": "Café Marly", "city": "Paris"]]] {
    let data = try JSONSerialization.data(withJSONObject: [
      "status": "ready", "places": names, "cities": ["Paris"], "placePins": pins
    ])
    let result = try JSONDecoder().decode(ShareResult.self, from: data)
    #expect(result.spots.count == 8)
    #expect(result.hiddenCount == 5)
    #expect(result.spots[5].name == (pins.isEmpty ? "Cafe Marly" : "Café Marly"))
    #expect(result.spots.last?.name == "Le Relais de l’Entrecote")
  }
  let partial = Data(#"{"status":"processing","previewNames":["Cafe Marly","Café Marly","Park"]}"#.utf8)
  let preview = try JSONDecoder().decode(ShareResult.self, from: partial)
  #expect(preview.spots.map(\.name) == ["Cafe Marly", "Park"])
  #expect(preview.skeletonCount == 1)
}

@Test func distinctShareBranchesAndUnpinnedNamesSurviveDeduplication() throws {
  let data = Data("""
    {"status":"ready","places":["Cafe","West Branch","Park"],"placePins":[
      {"name":"Cafe","city":"Paris","appleId":"west"},
      {"name":"Cafe","city":"Paris","appleId":"east"},
      {"name":"West Branch","city":"Paris","appleId":"west"},
      {"name":"Cafe","city":"Lyon"}]}
    """.utf8)
  let result = try JSONDecoder().decode(ShareResult.self, from: data)
  #expect(result.spots.map(\.name) == ["Cafe", "Cafe", "Cafe", "Park"])
  #expect(result.spots.compactMap(\.city) == ["Paris", "Paris", "Lyon"])
}
