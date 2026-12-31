import CoreFoundation
import Darwin
import Foundation
import UniformTypeIdentifiers

public struct InboxPayload: Codable, Sendable {
  public enum Kind: String, Codable, Sendable { case link, image, note, place }
  public let kind: Kind
  public let value: String
  public let operationID: String
  public let siri: Bool?
  public let spaceID: String?
  public let context: String?
  public let sticker: Bool?

  public init(kind: Kind, value: String, operationID: String = "share:\(UUID().uuidString)", siri: Bool = false, spaceID: String? = nil, context: String? = nil, sticker: Bool? = nil) {
    self.kind = kind
    self.value = value
    self.operationID = operationID
    self.siri = siri
    self.spaceID = spaceID
    self.context = context.map { String($0.prefix(8000)) }
    self.sticker = sticker
  }
}

public enum ShareAttachment: Sendable {
  case payload(InboxPayload)
  case caption(String)

  @MainActor public static func firstAvailable<T: Sendable>(_ offers: [T], read: @MainActor (T) async throws -> Self?) async throws -> Self? {
    var failure: Error?
    for offer in offers {
      do { if let found = try await read(offer) { return found } }
      catch { failure = error }
    }
    if let failure { throw failure }
    return nil
  }

  @MainActor public static func loadLink(from provider: NSItemProvider, type: UTType) async throws -> ShareAttachment? {
    try await withCheckedThrowingContinuation { continuation in
      provider.loadItem(forTypeIdentifier: type.identifier, options: nil) { item, error in
        if let error { continuation.resume(throwing: error); return }
        if let url = item as? URL {
          continuation.resume(returning: ShareAttachment.webLink(url.absoluteString))
          return
        }
        let text = (item as? String) ?? (item as? Data).flatMap { String(data: $0, encoding: .utf8) }
        continuation.resume(returning: text.flatMap { type == .url ? ShareAttachment.webLink($0) : .caption($0) })
      }
    }
  }

  public static func webLink(_ text: String) -> Self? {
    guard let url = SharedWebLink.explicit(text) else { return nil }
    return .payload(InboxPayload(kind: .link, value: url))
  }

  public static func payloads(_ attachments: [Self]) -> [InboxPayload] {
    let explicit = attachments.compactMap { attachment -> String? in
      guard case let .payload(item) = attachment, item.kind == .link else { return nil }
      return item.value
    }
    let resolved = attachments.compactMap { attachment -> InboxPayload? in
      switch attachment {
      case .payload(let item): return item
      case .caption(let text):
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return nil }
        if let url = SharedWebLink.first(in: text, explicitLinks: explicit) {
          return InboxPayload(kind: .link, value: url)
        }
        return InboxPayload(kind: .note, value: text)
      }
    }
    let containsLink = resolved.contains { $0.kind == .link }
    var links = Set<String>()
    return resolved.filter { item in
      switch item.kind {
      case .image, .place: true
      case .link: links.insert(item.value).inserted
      case .note: !containsLink
      }
    }
  }
}

public enum ShareInboxError: Error, Equatable, Sendable {
  case ownerChanged, nothingToSave, longNoteNeedsRecovery
}

public struct PendingShare: Sendable {
  public enum Content: Sendable {
    case link(String)
    case image(URL)
    case note(String)
    case place(PickedPlace)
  }

  public struct Delivery: Sendable {
    public let content: Content
    public let operationID: String
    public let siri: Bool
    public let spaceID, context: String?
    public let sticker: Bool
    fileprivate let receipt: URL?
    public var confirmed: Bool {
      guard let receipt else { return false }
      return FileManager.default.fileExists(atPath: receipt.path)
    }
  }

  public let delivery: Result<Delivery, any Error>
  fileprivate let manifest: URL
  private let inbox: ShareInbox
  private let owner: String

  fileprivate init(manifest: URL, inbox: ShareInbox, owner: String) {
    self.manifest = manifest
    self.inbox = inbox
    self.owner = owner
    delivery = Result {
      let payload = try JSONDecoder().decode(InboxPayload.self, from: Data(contentsOf: manifest))
      let content: Content
      switch payload.kind {
      case .link:
        content = .link(payload.value)
      case .note:
        content = .note(payload.value)
      case .place:
        content = .place(try PickedPlace.decode(payload.value))
      case .image:
        guard UUID(uuidString: payload.value) != nil else { throw CocoaError(.fileReadCorruptFile) }
        content = .image(manifest.deletingLastPathComponent().appending(path: payload.value))
      }
      return Delivery(content: content, operationID: payload.operationID, siri: payload.siri == true,
        spaceID: payload.spaceID, context: payload.context, sticker: payload.sticker == true,
        receipt: payload.kind == .link ? manifest.appendingPathExtension("confirmed") : nil)
    }
  }

  fileprivate enum Hold: String { case waiting, dismissed, released }
  private var holdMarker: URL { manifest.appendingPathExtension("held") }

  fileprivate var hold: Hold? {
    guard case .success(let delivery) = delivery, !delivery.confirmed,
      let mark = try? String(contentsOf: holdMarker, encoding: .utf8) else { return nil }
    return Hold(rawValue: mark)
  }
  fileprivate var held: Bool { hold == .waiting || hold == .dismissed }

  fileprivate func mark(_ hold: Hold) throws {
    try Data(hold.rawValue.utf8).write(to: holdMarker, options: .atomic)
  }

  public func discard() throws {
    try removeManifest()
    if case let .success(upload) = delivery, case let .image(file) = upload.content {
      inbox.removeUnreferencedImage(file, in: manifest.deletingLastPathComponent())
    }
  }

  public func copyAndRemoveNote(for owner: String, _ copy: (String) -> Bool) throws -> Bool {
    guard owner == self.owner else { throw ShareInboxError.ownerChanged }
    let batch = manifest.deletingLastPathComponent()
    try inbox.checkOwner(owner, of: batch)
    let current = try PendingShare(manifest: manifest, inbox: inbox, owner: owner).delivery.get()
    guard case .success(let expected) = delivery, current.operationID == expected.operationID,
      case let .note(text) = current.content, copy(text) else { return false }
    try removeManifest()
    return true
  }

  fileprivate func removeManifest() throws {
    try inbox.checkOwner(owner, of: manifest.deletingLastPathComponent())
    try FileManager.default.removeItem(at: manifest)
  }
}

public struct ShareInbox: Sendable {
  public static let notification = "app.shelvr.share-inbox.ready"
  private static let stagingLifetime: TimeInterval = 24 * 60 * 60
  private static let signedOutLifetime: TimeInterval = 30 * 24 * 60 * 60
  private static let unsignedOwner = "awaiting-sign-in"
  let directory: URL

  public struct FailedShare: Sendable {
    public let share: PendingShare
    public let error: any Error
  }

  public struct Waiting: Equatable, Sendable {
    public let operationIDs: Set<String>
    public let onlyLinks: Bool
    public let onlyPhotos: Bool
    public let dismissed: Bool
    public var count: Int { operationIDs.count }
  }

  public init(directory: URL) { self.directory = directory }

  public static func system() -> ShareInbox? {
    guard let group = Bundle.main.object(forInfoDictionaryKey: "ShelvrAppGroup") as? String,
      let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
    else { return nil }
    return ShareInbox(directory: root.appending(path: "SwiftShareInbox"))
  }

  public var activeOwner: String? { try? owner(of: directory) }

  public func activate(_ owner: String?) throws {
    try withLock {
      let previous = try currentOwner()
      let marker = directory.appending(path: "owner")
      if previous != owner { try removeIfPresent(directory.appending(path: "capture-session")) }
      let pending = try batches().filter { (try? self.owner(of: $0)) == Self.unsignedOwner }
      let signedOut = directory.appending(path: "signed-out")
      if let owner {
        try removeIfPresent(signedOut)
        if let previous, previous != owner {
          for batch in pending { try removeIfPresent(batch) }
        }
        if previous != owner { try Data(owner.utf8).write(to: marker, options: .atomic) }
        if previous == nil || previous == owner {
          for batch in pending { try Data(owner.utf8).write(to: batch.appending(path: "owner"), options: .atomic) }
        }
      } else {
        try removeIfPresent(marker)
        if !FileManager.default.fileExists(atPath: signedOut.path) { try Data().write(to: signedOut) }
        let expired = age(of: signedOut) > Self.signedOutLifetime
        for batch in try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil) {
          switch batch.pathExtension {
          case "ready" where expired && (try? self.owner(of: batch)) != Self.unsignedOwner: try removeIfPresent(batch)
          case "staging" where age(of: batch) > Self.stagingLifetime: try removeIfPresent(batch)
          default: break
          }
        }
      }
    }
  }

  public func discardAll() throws {
    try withLock {
      var failure: (any Error)?
      for entry in try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)
      where entry.lastPathComponent != "inbox.lock" {
        do { try removeIfPresent(entry) } catch { failure = failure ?? error }
      }
      if let failure { throw failure }
    }
  }

  public func prune(keeping owner: String?) throws {
    try withLock {
      guard try currentOwner() == owner else { throw ShareInboxError.ownerChanged }
      try pruneBatches(keeping: owner ?? Self.unsignedOwner)
    }
  }

  private func age(of entry: URL) -> TimeInterval {
    Date().timeIntervalSince((try? entry.resourceValues(forKeys: [.creationDateKey]).creationDate) ?? Date())
  }

  private func pruneBatches(keeping owner: String?) throws {
    let entries = try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: [.creationDateKey])
    for batch in entries {
      switch batch.pathExtension {
      case "ready":
        if owner == nil || (try? self.owner(of: batch)) != owner { try removeIfPresent(batch) }
      case "staging":
        if age(of: batch) > Self.stagingLifetime { try removeIfPresent(batch) }
      default: break
      }
    }
  }

  public func stage(owner: String?) throws -> URL {
    try withLock {
      guard try currentOwner() == owner else { throw ShareInboxError.ownerChanged }
      let folder = directory.appending(path: UUID().uuidString + ".staging")
      let session = try captureSession()
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
      do {
        try Data((owner ?? Self.unsignedOwner).utf8).write(to: folder.appending(path: "owner"))
        try session.write(to: folder.appending(path: "capture-session"))
      }
      catch { try? removeIfPresent(folder); throw error }
      return folder
    }
  }

  public func newImage(in stage: URL) -> (file: URL, payload: InboxPayload) {
    let name = UUID().uuidString
    return (stage.appending(path: name), InboxPayload(kind: .image, value: name))
  }

  public func publish(_ payloads: [InboxPayload], in stage: URL) throws {
    guard !payloads.isEmpty else { throw ShareInboxError.nothingToSave }
    let owner = try owner(of: stage)
    for (index, payload) in payloads.enumerated() {
      try JSONEncoder().encode(payload).write(to: stage.appending(path: "\(index).json"))
    }
    try withLock {
      let active = try currentOwner() ?? Self.unsignedOwner
      let stagedSession = try Data(contentsOf: stage.appending(path: "capture-session"))
      guard active == owner, stagedSession == (try captureSession()) else { throw ShareInboxError.ownerChanged }
      try FileManager.default.moveItem(at: stage, to: stage.deletingPathExtension().appendingPathExtension("ready"))
    }
    CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(),
      CFNotificationName(Self.notification as CFString), nil, nil, true)
  }

  public func acknowledgeLink(_ link: InboxPayload, stagedAt stage: URL, owner: String) throws {
    let batch = stage.deletingPathExtension().appendingPathExtension("ready")
    try withLock {
      guard batch.deletingLastPathComponent().standardizedFileURL.path == directory.standardizedFileURL.path,
        link.kind == .link else { throw ShareInboxError.nothingToSave }
      try checkOwner(owner, of: batch)
      let files = try manifests(in: batch)
      guard files.count == 1, let file = files.first,
        case let .success(delivery) = PendingShare(manifest: file, inbox: self, owner: owner).delivery,
        let receipt = delivery.receipt, delivery.operationID == link.operationID else { throw ShareInboxError.nothingToSave }
      try Data().write(to: receipt, options: .atomic)
    }
  }

  public func queuedSiriDelivery(operationID: String, owner: String) -> PendingShare.Delivery? {
    guard activeOwner == owner else { return nil }
    for batch in (try? batches()) ?? [] where (try? self.owner(of: batch)) == owner {
      for manifest in (try? manifests(in: batch)) ?? [] {
        let share = PendingShare(manifest: manifest, inbox: self, owner: owner)
        guard case let .success(delivery) = share.delivery,
          delivery.siri, delivery.operationID == operationID else { continue }
        return activeOwner == owner ? delivery : nil
      }
    }
    return nil
  }

  public func queuedLinks(owner: String) -> [(link: String, operationID: String)] {
    guard activeOwner == owner else { return [] }
    var links: [(link: String, operationID: String)] = []
    for batch in (try? batches()) ?? [] where (try? self.owner(of: batch)) == owner {
      for manifest in (try? manifests(in: batch)) ?? [] {
        guard case let .success(delivery) = PendingShare(manifest: manifest, inbox: self, owner: owner).delivery,
          case let .link(link) = delivery.content, delivery.spaceID == nil else { continue }
        links.append((link, delivery.operationID))
      }
    }
    return links
  }

  private func refused(owner: String) -> [(share: PendingShare, delivery: PendingShare.Delivery)] {
    guard activeOwner == owner else { return [] }
    return ((try? batches()) ?? []).filter { (try? self.owner(of: $0)) == owner }
      .flatMap { (try? manifests(in: $0)) ?? [] }
      .compactMap { manifest in
        let share = PendingShare(manifest: manifest, inbox: self, owner: owner)
        guard share.hold != nil, let delivery = try? share.delivery.get() else { return nil }
        return (share, delivery)
      }
  }

  public func waiting(owner: String) -> Waiting? {
    let held = refused(owner: owner).filter(\.share.held)
    guard !held.isEmpty else { return nil }
    return Waiting(operationIDs: Set(held.map(\.delivery.operationID)),
      onlyLinks: held.allSatisfy { if case .link = $0.delivery.content { true } else { false } },
      onlyPhotos: held.allSatisfy { if case .image = $0.delivery.content { true } else { false } },
      dismissed: held.allSatisfy { $0.share.hold == .dismissed })
  }

  public func dismissWaiting(owner: String) throws {
    for (share, _) in refused(owner: owner) where share.held { try share.mark(.dismissed) }
  }

  public func release(owner: String, pro: Bool, freeSaves: Int) throws -> Bool {
    let refused = refused(owner: owner)
    let held = refused.filter(\.share.held)
    let allowed = pro ? held[...] : held.filter {
      if case .image = $0.delivery.content { false } else { true }
    }.prefix(max(0, freeSaves - (refused.count - held.count)))
    for (share, _) in allowed { try share.mark(.released) }
    return !allowed.isEmpty
  }

  @MainActor public func drain(owner: String, send: (PendingShare.Delivery) async throws -> Void,
    needsPlan: (any Error) -> Bool = { _ in false }, batchFinished: () -> Void = {}) async throws -> FailedShare? {
    guard activeOwner == owner else { throw ShareInboxError.ownerChanged }
    var firstFailure: FailedShare?
    for batch in try batches() where (try? self.owner(of: batch)) == owner {
      for file in try manifests(in: batch) {
        try Task.checkCancellation()
        try checkOwner(owner, of: batch)
        let share = PendingShare(manifest: file, inbox: self, owner: owner)
        if share.held { continue }
        do {
          try await send(share.delivery.get())
          try Task.checkCancellation()
          try share.removeManifest()
        } catch is CancellationError { throw CancellationError() }
        catch ShareInboxError.ownerChanged { throw ShareInboxError.ownerChanged }
        catch {
          try Task.checkCancellation()
          try checkOwner(owner, of: batch)
          var failure = error
          if needsPlan(error) {
            do { try share.mark(.waiting); continue } catch { failure = error }
          }
          if firstFailure == nil { firstFailure = FailedShare(share: share, error: failure) }
        }
      }
      if try manifests(in: batch).isEmpty { try removeIfPresent(batch) }
      batchFinished()
    }
    return firstFailure
  }

  fileprivate func checkOwner(_ owner: String, of batch: URL) throws {
    guard activeOwner == owner, (try? self.owner(of: batch)) == owner else { throw ShareInboxError.ownerChanged }
  }

  func batches() throws -> [URL] {
    try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: [.creationDateKey])
      .filter { $0.pathExtension == "ready" }
      .map { ($0, (try? $0.resourceValues(forKeys: [.creationDateKey]).creationDate) ?? .distantPast) }
      .sorted { ($0.1, $0.0.lastPathComponent) < ($1.1, $1.0.lastPathComponent) }
      .map(\.0)
  }

  private func owner(of batch: URL) throws -> String {
    let value = try String(contentsOf: batch.appending(path: "owner"), encoding: .utf8)
    guard !value.isEmpty else { throw ShareInboxError.ownerChanged }
    return value
  }

  private func currentOwner() throws -> String? {
    do { return try owner(of: directory) }
    catch let error as CocoaError where error.code == .fileReadNoSuchFile { return nil }
  }

  private func captureSession() throws -> Data {
    let marker = directory.appending(path: "capture-session")
    do { return try Data(contentsOf: marker) }
    catch let error as CocoaError where error.code == .fileReadNoSuchFile {
      let session = Data(UUID().uuidString.utf8)
      try session.write(to: marker, options: .atomic)
      return session
    }
  }

  private func withLock<T>(_ operation: () throws -> T) throws -> T {
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    var location = URL(filePath: directory.path, directoryHint: .isDirectory)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try location.setResourceValues(values)

    let lock = open(directory.appending(path: "inbox.lock").path, O_CREAT | O_RDWR, S_IRUSR | S_IWUSR)
    guard lock >= 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
    defer { close(lock) }
    while flock(lock, LOCK_EX) == -1 {
      if errno != EINTR { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
    }
    return try operation()
  }

  func manifests(in batch: URL) throws -> [URL] {
    try FileManager.default.contentsOfDirectory(at: batch, includingPropertiesForKeys: nil)
      .filter { $0.pathExtension == "json" }.sorted { $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending }
  }

  fileprivate func removeUnreferencedImage(_ file: URL, in batch: URL) {
    guard let id = UUID(uuidString: file.lastPathComponent) else { return }
    let referenced = try? manifests(in: batch).contains { manifest in
      let item = try JSONDecoder().decode(InboxPayload.self, from: Data(contentsOf: manifest))
      return item.kind == .image && UUID(uuidString: item.value) == id
    }
    if referenced == false { try? removeIfPresent(file) }
  }

  private func removeIfPresent(_ file: URL) throws {
    do { try FileManager.default.removeItem(at: file) }
    catch let error as CocoaError where error.code == .fileNoSuchFile || error.code == .fileReadNoSuchFile {}
  }
}
