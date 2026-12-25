import Combine
import ConvexMobile
import Foundation
import ShelvrInbox

public struct EditablePlace: Codable, Hashable, Sendable, ConvexEncodable {
  public let name: String
  public var city: String?
  public let lat: Double?
  public let lng: Double?
  public let appleId: String?
  public let category: String?

  func isLaterReading(of place: EditablePlace) -> Bool {
    if let appleId, let other = place.appleId { return appleId == other }
    guard PlaceIdentity.key(name) == PlaceIdentity.key(place.name) else { return false }
    if place.lat != nil, lat != place.lat || lng != place.lng { return false }
    guard let city, let other = place.city else { return true }
    return PlaceIdentity.key(city) == PlaceIdentity.key(other)
  }
}

public struct SavePlaces: Decodable, Sendable {
  public let version: String
  public let ready: Bool
  public let places: [EditablePlace]
  var unplaced: [LookupFailure]? = nil

  struct LookupFailure: Decodable, Sendable {
    let name: String
    let reason: String
  }

  public func explanation(for name: String) -> String {
    switch unplaced?.first(where: { SpotName.key($0.name) == SpotName.key(name) })?.reason {
    case "notFound": "spots.noMatch"
    case "farAway": "spots.tooFar"
    case "noAnswer": "spots.mapsUnavailable"
    case "noLookup": "spots.lookupSkipped"
    default: "spots.notOnMap"
    }
  }
}

public struct PlaceEdits: Sendable {
  public let original: SavePlaces
  public var places: [EditablePlace]

  public init(_ original: SavePlaces) {
    self.original = original
    places = original.places
  }

  public var changed: Bool { places != original.places }

  public func isStored(in latest: SavePlaces) -> Bool {
    places.count == latest.places.count && Set(places) == Set(latest.places)
  }

  public func replayed(onto latest: SavePlaces) -> Self {
    let kept = places.filter(original.places.contains)
    var next = Self(latest), removed = original.places, position = 0
    for place in kept {
      if let index = removed.firstIndex(of: place) { removed.remove(at: index) }
    }
    for place in removed {
      let index = next.places.firstIndex(of: place) ?? next.places.firstIndex { found in
        found.isLaterReading(of: place) && !kept.contains(where: found.isLaterReading)
      }
      if let index { next.places.remove(at: index) }
    }
    for place in places {
      let isKept = kept.contains(place)
      let index = next.places.firstIndex(of: place)
        ?? (isKept ? next.places.firstIndex { $0.isLaterReading(of: place) } : nil)
      if let index {
        position = index + 1
      } else if !isKept {
        next.places.insert(place, at: position)
        position += 1
      }
    }
    return next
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

  public func markSaveOpened(_ id: String) async throws {
    try await client.mutation("notifications:markItemOpened", with: ["itemId": id])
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
