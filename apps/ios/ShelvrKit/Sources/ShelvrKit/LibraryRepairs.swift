import Combine
import ConvexMobile
import Foundation

public struct EditablePlace: Codable, Equatable, Sendable, ConvexEncodable {
  public let name: String
  public var city: String?
  public let lat: Double?
  public let lng: Double?
  public let appleId: String?
  public let category: String?

  func isLaterReading(of place: EditablePlace) -> Bool {
    if let appleId, let other = place.appleId { return appleId == other }
    guard name.caseInsensitiveCompare(place.name) == .orderedSame else { return false }
    guard let city, let other = place.city else { return true }
    return city.caseInsensitiveCompare(other) == .orderedSame
  }
}

public struct SavePlaces: Decodable, Sendable {
  public let version: String
  public let ready: Bool
  public let places: [EditablePlace]

  public func replaying(_ edited: [EditablePlace], madeTo original: [EditablePlace]) -> [EditablePlace] {
    var removed = original, added = [EditablePlace](), merged = places
    for place in edited {
      if let index = removed.firstIndex(of: place) { removed.remove(at: index) } else { added.append(place) }
    }
    for place in removed {
      let index = merged.firstIndex(of: place)
        ?? merged.firstIndex { !original.contains($0) && $0.isLaterReading(of: place) }
      if let index { merged.remove(at: index) }
    }
    for place in added where !merged.contains(where: { $0 == place || $0.appleId != nil && $0.appleId == place.appleId }) {
      merged.append(place)
    }
    return merged
  }

  public func alreadyHolds(_ edited: [EditablePlace], madeTo original: [EditablePlace]) -> Bool {
    replaying(edited, madeTo: original) == places && places.allSatisfy { original.contains($0) || edited.contains($0) }
  }
}

public struct PlaceMatches: Decodable, Sendable {
  public struct Match: Decodable, Sendable {
    public let place: EditablePlace
    public let area: String?
    private enum CodingKeys: String, CodingKey { case area }

    public init(from decoder: Decoder) throws {
      place = try EditablePlace(from: decoder)
      area = try decoder.container(keyedBy: CodingKeys.self).decodeIfPresent(String.self, forKey: .area)
    }
  }

  public let available: Bool
  public let places: [Match]
}

extension LibrarySave {
  public func canRetry(at date: Date) -> Bool {
    if status == "processing" { return (processingStartedAt ?? _creationTime) < date.timeIntervalSince1970 * 1000 - 900_000 }
    if status == "failed" { return !["not_found", "image_too_large"].contains(failureReason) }
    return status == "ready" && enrichment == "partial"
  }

  public var noPlaceKey: String {
    if status == "failed" || enrichment == "partial" { return "homePlaces.reviewFailed" }
    return placesSkipped == true ? "homePlaces.noPlaceSkipped" : "homePlaces.noPlaceNone"
  }
}

public enum RetryOutcome: String, Decodable, Sendable {
  case scheduled, processing, notRetryable

  public init(from decoder: Decoder) throws {
    self = Self(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .notRetryable
  }

  public var messageKey: String? {
    switch self {
    case .processing: "item.stillWorking"
    case .scheduled, .notRetryable: nil
    }
  }
}

extension Backend {
  public func retrySave(_ id: String) async throws -> RetryOutcome {
    try await client.mutation("items:retryItem", with: ["id": id])
  }

  public func deleteSave(_ id: String) async throws {
    try await client.mutation("items:deleteItem", with: ["id": id])
  }

  public func placesForSave(_ id: String) -> some AsyncSequence<SavePlaces?, any Error> {
    query("placeCorrections:getPlaces", with: ["itemId": id], as: SavePlaces?.self)
  }

  public func readyPlaces(_ id: String, within seconds: Double) async throws -> SavePlaces? {
    try await withDeadline(seconds) { [self] in
      for try await value in placesForSave(id) where value?.ready != false { return value }
      return nil
    }
  }

  public func findPlace(_ query: String, city: String, id: String) async throws -> PlaceMatches {
    try await client.readOnlyAction("placeCorrectionSearch:search", with: ["itemId": id, "city": city, "query": query])
  }

  public func savePlaces(_ places: [EditablePlace], version: String, id: String) async throws {
    let values: [ConvexEncodable?] = places.map { $0 }
    try await client.mutation("placeCorrections:savePlaces", with: ["itemId": id, "version": version, "places": values])
  }
}
