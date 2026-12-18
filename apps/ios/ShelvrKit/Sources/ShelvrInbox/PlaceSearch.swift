import Foundation
import MapKit

public struct PickedPlace: Codable, Hashable, Sendable {
  public let name: String
  public let city: String
  public let address: String?
  public let lat: Double
  public let lng: Double
  public let category: String?

  public init(name: String, city: String, address: String?, lat: Double, lng: Double, category: String?) {
    self.name = name
    self.city = city
    self.address = address
    self.lat = lat
    self.lng = lng
    self.category = category
  }

  public init?(_ item: MKMapItem) {
    let mark = item.placemark
    guard let name = item.name?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty,
      let city = mark.locality ?? mark.subAdministrativeArea ?? mark.administrativeArea, !city.isEmpty,
      CLLocationCoordinate2DIsValid(mark.coordinate) else { return nil }
    self.init(name: name, city: city, address: mark.title, lat: mark.coordinate.latitude, lng: mark.coordinate.longitude,
      category: item.pointOfInterestCategory.map { Self.category($0.rawValue) })
  }

  static func category(_ raw: String) -> String {
    raw.hasPrefix("MKPOICategory") ? String(raw.dropFirst("MKPOICategory".count)) : raw
  }

  public func payload(operationID: String = "place:\(UUID().uuidString)", siri: Bool = false) throws -> InboxPayload {
    InboxPayload(kind: .place, value: String(decoding: try JSONEncoder().encode(self), as: UTF8.self),
      operationID: operationID, siri: siri)
  }

  public static func decode(_ value: String) throws -> Self {
    try JSONDecoder().decode(Self.self, from: Data(value.utf8))
  }
}

public enum PlaceSearch {
  public static let limit = 5

  public enum Outcome: Sendable, Equatable {
    case found([PickedPlace]), none, failed
  }

  public static func query(_ text: String) -> String? {
    let words = text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    return words.isEmpty ? nil : String(words.prefix(200))
  }

  public static func outcome(_ places: [PickedPlace]) -> Outcome {
    var seen = Set<String>()
    let unique = places.filter { seen.insert("\($0.name)|\($0.lat)|\($0.lng)").inserted }
    return unique.isEmpty ? .none : .found(Array(unique.prefix(limit)))
  }

  public static func outcome(_ error: any Error) -> Outcome {
    (error as? MKError)?.code == .placemarkNotFound ? .none : .failed
  }

  @MainActor public static func run(_ text: String, near region: MKCoordinateRegion? = nil) async -> Outcome {
    guard let query = query(text) else { return .none }
    let request = MKLocalSearch.Request()
    request.naturalLanguageQuery = query
    request.resultTypes = .pointOfInterest
    if let region { request.region = region }
    do { return outcome(try await MKLocalSearch(request: request).start().mapItems.compactMap(PickedPlace.init)) }
    catch { return outcome(error) }
  }

  @MainActor public static func resolve(_ completion: MKLocalSearchCompletion) async -> Outcome {
    do { return outcome(try await MKLocalSearch(request: .init(completion: completion)).start().mapItems.compactMap(PickedPlace.init)) }
    catch { return outcome(error) }
  }
}
