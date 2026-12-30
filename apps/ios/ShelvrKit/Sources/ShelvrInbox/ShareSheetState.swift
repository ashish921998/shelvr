import Foundation

public enum ShareSheetState: Sendable {
  case reading, confirm(signedIn: Bool), sending, queued(signedIn: Bool), inputFailed, unavailable
  case checking(operationID: String), finding(operationID: String, ShareResult)
  case pending(operationID: String), unknown(operationID: String)
  case progressUnavailable, failed, empty, skipped, found(ShareResult)
  case searchingPlaces, places([PickedPlace]), noPlace, searchFailed, needsPro(operationID: String, openFailed: Bool = false)

  public var pollingID: String? {
    switch self {
    case .checking(let id), .finding(let id, _): id
    default: nil
    }
  }

  public enum Action: Equatable, Sendable {
    case publish, retryInput, checkAgain(String), seePlans(String), done

    public func label(_ copy: Copy) -> String {
      switch self {
      case .publish: copy("common.save")
      case .retryInput: copy("common.tryAgain")
      case .checkAgain: copy("share.checkAgain")
      case .seePlans: copy("freePlan.seePlans")
      case .done: copy("common.done")
      }
    }
  }

  public var action: Action? {
    switch self {
    case .reading, .sending, .searchingPlaces: nil
    case .confirm, .places: .publish
    case .inputFailed, .searchFailed: .retryInput
    case .pending(let id), .unknown(let id): .checkAgain(id)
    case .checking, .finding, .queued, .unavailable, .progressUnavailable, .empty, .skipped, .failed, .found, .noPlace, .needsPro(_, true): .done
    case .needsPro(let id, false): .seePlans(id)
    }
  }

  func poll(using client: ShareLinkClient) async -> Self {
    guard let id = pollingID else { return self }
    do {
      return received(try await client.result(id))
    } catch is ShareLinkClient.ProgressUnavailable {
      return .progressUnavailable
    } catch URLError.userAuthenticationRequired {
      return .progressUnavailable
    } catch {
      return received(nil)
    }
  }

  func received(_ result: ShareResult?) -> Self {
    guard let id = pollingID else { return self }
    guard let result else { return .unknown(operationID: id) }
    switch result.status {
    case "processing": return .finding(operationID: id, result)
    case "failed": return .failed
    case "ready" where result.spots.isEmpty: return result.partial ? .failed : result.placesSkipped ? .skipped : .empty
    case "ready": return .found(result)
    default: return .unknown(operationID: id)
    }
  }

  public var atDeadline: Self {
    switch self {
    case .finding(let id, _): .pending(operationID: id)
    case .checking(let id): .unknown(operationID: id)
    default: self
    }
  }

  public var result: ShareResult? {
    switch self {
    case .finding(_, let result), .found(let result): result
    default: nil
    }
  }

  public init(_ outcome: PlaceSearch.Outcome) {
    switch outcome {
    case .found(let places): self = .places(places)
    case .none: self = .noPlace
    case .failed: self = .searchFailed
    }
  }

  public init(saveFailure: any Error, operationID: String) {
    self = saveFailure is ShareLinkClient.ProRequired ? .needsPro(operationID: operationID) : .queued(signedIn: true)
  }

  public func autoCloses(voiceOver: Bool) -> Bool {
    guard case .found(let result) = self else { return false }
    return !voiceOver && !result.partial && result.hiddenCount == 0
  }

  public func title(_ copy: Copy) -> String {
    switch self {
    case .reading: copy("share.reading")
    case .confirm: copy("capture.add")
    case .sending: copy("spots.finding")
    case .checking: copy("share.checking")
    case .finding, .pending: copy("capture.linkSaved")
    case .unknown: copy("share.statusUnknown")
    case .progressUnavailable: copy("share.progressUnavailable")
    case .failed: copy("homePlaces.reviewFailed")
    case .empty: copy("homePlaces.noPlaceNone")
    case .skipped: copy("share.success")
    case .found(let result) where result.mappedCount > 0:
      result.mappedCity.map { copy("share.placesIn", count: result.mappedCount, ["city": $0]) }
        ?? copy("share.placesMapped", count: result.mappedCount)
    case .found(let result): copy("spots.count", count: result.spots.count)
    case .queued(let signedIn): copy(signedIn ? "share.queued" : "share.queuedSignIn")
    case .inputFailed, .unavailable, .needsPro: copy("share.itemFailure")
    case .searchingPlaces: copy("placeSearch.searching")
    case .places: copy("placeSearch.pick")
    case .noPlace: copy("placeSearch.none")
    case .searchFailed: copy("placeSearch.failed")
    }
  }

  public func detail(_ copy: Copy, pinsChecked: Bool) -> String? {
    switch self {
    case .confirm(let signedIn): return copy(signedIn ? "share.openToFinish" : "share.openToSignIn")
    case .failed:
      return retryHelp(copy)
    case .skipped:
      return copy("share.placesSkipped")
    case .noPlace:
      return copy("placeSearch.noneDetail")
    case .needsPro(_, let openFailed):
      return (["freePlan.leftBody", "share.linkWaiting"] + (openFailed ? ["share.openForPlans"] : []))
        .map { copy($0) }.joined(separator: " ")
    case .found(let result) where result.partial:
      return copy("share.partialFound") + " " + retryHelp(copy)
    case .found(let result) where result.unmappedCount > 0 && (result.mappedCount > 0 || pinsChecked):
      return copy("spots.unmapped", count: result.unmappedCount)
    case .empty:
      return copy("share.savedNoPlaces", ["library": copy("navigation.library"), "allSaves": copy("homePlaces.allSaves")])
    case .pending, .unknown, .progressUnavailable:
      return copy("share.savedLinkHelp", ["library": copy("navigation.library"), "allSaves": copy("homePlaces.allSaves")])
    default: return nil
    }
  }

  private func retryHelp(_ copy: Copy) -> String {
    copy("share.readFailedHelp", ["library": copy("navigation.library"), "allSaves": copy("homePlaces.allSaves"),
      "retry": copy("common.retry")])
  }
}
