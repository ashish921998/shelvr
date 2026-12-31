import Foundation
import ShelvrInbox

@MainActor
protocol ShareSaver {
  var userID: String? { get }
  func saveLink(_ url: String, operationID: String, source: SaveSource, analyticsSessionID: String?, checkpoint: () throws -> Void) async throws -> String
  func saveNote(_ text: String, operationID: String, source: SaveSource, analyticsSessionID: String?, checkpoint: () throws -> Void) async throws
  func savePlace(_ place: PickedPlace, operationID: String, source: SaveSource?, checkpoint: () throws -> Void) async throws
  func savePhoto(_ photo: ImportPhoto, operationID: String, source: SaveSource, analyticsSessionID: String?, checkpoint: () throws -> Void) async throws -> String
}

extension Backend: ShareSaver {}

@MainActor
public struct ShareInboxProcessor {
  public typealias SiriDelivery = @MainActor (PendingShare.Delivery, String, () throws -> Void) async throws -> Void

  public struct Attempt: Equatable, Sendable {
    public let operationID: String
    public let kind: String
    public let source: SaveSource

    init(_ delivery: PendingShare.Delivery) {
      operationID = delivery.operationID
      source = delivery.siri ? .siri : .shareExtension
      switch delivery.content {
      case .link: kind = "link"
      case .note: kind = "note"
      case .place: kind = "place"
      case .image: kind = "image"
      }
    }
  }

  public enum Event: Equatable, Sendable {
    case started(Attempt)
    case failed(Attempt, SaveFailure)
    case held(operationID: String)
    case saved(count: Int)
    case linkShared(operationID: String, itemID: String?)
  }

  public struct Failure: Sendable {
    public let share: PendingShare?
    public var operationID: String? { try? share?.delivery.get().operationID }
    public let copyKey: String
    public let canRecoverNote: Bool
    public let requiresPro: Bool
    public let canRetry: Bool

    public init(
      share: PendingShare? = nil,
      copyKey: String = "share.retryHelp",
      canRecoverNote: Bool = false,
      requiresPro: Bool = false,
      canRetry: Bool = true
    ) {
      self.share = share
      self.copyKey = copyKey
      self.canRecoverNote = canRecoverNote
      self.requiresPro = requiresPro
      self.canRetry = canRetry
    }
  }

  private let inbox: ShareInbox
  private let saver: any ShareSaver

  public init(inbox: ShareInbox, backend: Backend) {
    self.init(inbox: inbox, saver: backend)
  }

  init(inbox: ShareInbox, saver: any ShareSaver) {
    self.inbox = inbox
    self.saver = saver
  }

  public func updateOwner() throws { try inbox.activate(saver.userID) }

  public func drain(
    owner: String,
    analyticsSessionID: String? = nil,
    deliverSiri: SiriDelivery? = nil,
    observe: (Event) -> Void = { _ in }
  ) async throws -> Failure? {
    let checkpoint = {
      try Task.checkCancellation()
      guard saver.userID == owner else { throw ShareInboxError.ownerChanged }
    }
    try checkpoint()
    try updateOwner()
    try inbox.prune(keeping: owner)
    var saved = 0
    var failed = false
    let refusal = try await inbox.drain(owner: owner, send: { delivery in
      try checkpoint()
      let attempt = Attempt(delivery)
      let held = delivery.held
      if !held { observe(.started(attempt)) }
      do {
        let itemID = try await send(delivery, owner: owner, source: attempt.source, analyticsSessionID: analyticsSessionID,
          deliverSiri: deliverSiri, checkpoint: checkpoint)
        try checkpoint()
        if !delivery.siri { saved += 1 }
        if !delivery.siri, case .link = delivery.content {
          observe(.linkShared(operationID: delivery.operationID, itemID: itemID))
        }
      } catch {
        try checkpoint()
        if delivery.confirmed {
          saved += 1
          if !delivery.siri, case .link = delivery.content {
            observe(.linkShared(operationID: delivery.operationID, itemID: nil))
          }
          return
        }
        failed = true
        let failure = SaveFailure(error)
        if held, failure == .proRequired {
          observe(.held(operationID: attempt.operationID))
          throw ShareInboxError.held
        }
        observe(.failed(attempt, failure))
        throw error
      }
    }, batchFinished: {
      if !failed, saved > 0 { observe(.saved(count: saved)) }
      saved = 0
      failed = false
    })
    return refusal.map {
      if ($0.error as? ShareInboxError) == .longNoteNeedsRecovery {
        return Failure(share: $0.share, copyKey: "share.longNoteRecovery", canRecoverNote: true, canRetry: false)
      }
      let failure = SaveFailure($0.error)
      return Failure(share: $0.share, copyKey: Self.copyKey(for: $0.share, failure: failure),
        requiresPro: failure == .proRequired, canRetry: failure == .other)
    }
  }

  private func send(_ delivery: PendingShare.Delivery, owner: String, source: SaveSource, analyticsSessionID: String?,
    deliverSiri: SiriDelivery?, checkpoint: () throws -> Void) async throws -> String? {
    if delivery.confirmed { return nil }
    if case .place(let place) = delivery.content {
      try await saver.savePlace(place, operationID: delivery.operationID, source: source, checkpoint: checkpoint)
      return nil
    }
    if delivery.siri, let deliverSiri {
      try await deliverSiri(delivery, owner, checkpoint)
      return nil
    }
    switch delivery.content {
    case .link(let url):
      return try await saver.saveLink(url, operationID: delivery.operationID, source: source,
        analyticsSessionID: analyticsSessionID, checkpoint: checkpoint)
    case .note(let text):
      guard SiriText.fitsLibrary(text) else { throw ShareInboxError.longNoteNeedsRecovery }
      try await saver.saveNote(text, operationID: delivery.operationID, source: source,
        analyticsSessionID: analyticsSessionID, checkpoint: checkpoint)
    case .place: break
    case .image(let file):
      let photo = try await ImportPhoto.make(contentsOf: file)
      try checkpoint()
      _ = try await saver.savePhoto(photo, operationID: delivery.operationID, source: source,
        analyticsSessionID: analyticsSessionID, checkpoint: checkpoint)
    }
    return nil
  }

  private static func copyKey(for share: PendingShare, failure: SaveFailure) -> String {
    if failure == .other { return "share.retryHelp" }
    if failure == .proRequired, case .success(let delivery) = share.delivery {
      switch delivery.content {
      case .link, .note, .place: return "freePlan.leftBody"
      case .image: break
      }
    }
    return failure.photoCopyKey
  }
}
