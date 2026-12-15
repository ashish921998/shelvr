import Foundation

public struct MapFocus: Hashable, Sendable {
  public let place: MapPlace

  public init?(itemID: String, pin: EditablePlace) {
    guard let place = MapPlace.saved(itemID: itemID, pin: pin) else { return nil }
    self.place = place
  }

  public enum Target: Hashable, Sendable {
    case pin(label: String, sheet: MapPlace)
    case area(MapPlace)
  }

  public func target(in saved: [MapPlace]) -> Target {
    let key = MapPlace.key(place.name)
    let own = saved.filter {
      $0.source == place.source && MapPlace.key($0.name) == key && $0.lat == place.lat && $0.lng == place.lng
    }
    let apple = place.appleId.map { id in saved.filter { $0.isSaved && $0.appleId == id } } ?? []
    let labels = Set((own.isEmpty ? apple : own).map(\.id))
    guard labels.count == 1, let label = labels.first else { return .area(place) }
    return .pin(label: label, sheet: place)
  }
}
