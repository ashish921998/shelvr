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
}

public struct SavePlaces: Decodable, Sendable {
  public let version: String
  public let ready: Bool
  public let places: [EditablePlace]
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

public enum RetryOutcome: String, CaseIterable, Decodable, Sendable {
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
  public func aiAllowed() -> some AsyncSequence<Bool, any Error> {
    query("aiConsent:allowed", as: Bool.self)
  }

  public func unplacedPlaces(_ itemID: String) -> some AsyncSequence<[String]?, any Error> {
    query("placePins:unplacedPlaces", with: ["itemId": itemID], as: [String]?.self)
  }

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
    let read = Task {
      for try await value in placesForSave(id) where value?.ready != false { return value }
      return nil
    }
    let timer = Task {
      try? await Task.sleep(for: .seconds(seconds))
      read.cancel()
    }
    defer { timer.cancel() }
    return try await withTaskCancellationHandler { try await read.value } onCancel: { read.cancel() }
  }

  public func findPlace(_ query: String, city: String, id: String) async throws -> PlaceMatches {
    try await client.action("placeCorrectionSearch:search", with: ["itemId": id, "city": city, "query": query])
  }

  public func savePlaces(_ places: [EditablePlace], version: String, id: String) async throws {
    let values: [ConvexEncodable?] = places.map { $0 }
    try await client.mutation("placeCorrections:savePlaces", with: ["itemId": id, "version": version, "places": values])
  }
}
