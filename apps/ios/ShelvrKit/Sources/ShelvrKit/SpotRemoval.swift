import Foundation

public struct StagedPin: Equatable, Sendable {
  public let place: EditablePlace
  public let otherVenues: [String]
}

public enum SpotRemoval {
  public static func stage(_ pin: EditablePlace, among pins: [EditablePlace]) -> StagedPin {
    guard pin.appleId == nil else { return StagedPin(place: pin, otherVenues: []) }
    let venues = pins.compactMap { other in
      other.name == pin.name && other.lat == pin.lat && other.lng == pin.lng ? other.appleId : nil
    }
    return StagedPin(place: pin, otherVenues: venues)
  }

  public static func samePin(_ place: EditablePlace, _ staged: StagedPin) -> Bool {
    let removed = staged.place
    if let id = removed.appleId { return place.appleId == id }
    if let city = removed.city, place.city.map(key) != key(city) { return false }
    return place.name == removed.name && place.lat == removed.lat && place.lng == removed.lng
      && !(place.appleId.map(staged.otherVenues.contains) ?? false)
  }

  public static func kept(_ places: [EditablePlace], removing removed: [StagedPin]) -> [EditablePlace] {
    func labels(_ pin: EditablePlace) -> [EditablePlace] {
      places.filter { $0.lat == nil && label($0, of: pin) }
    }
    func otherBranches(_ place: EditablePlace, _ pin: EditablePlace) -> Bool {
      split(pin.name).area.isEmpty && !branch(place, of: pin).isEmpty
        && Set(labels(pin).map { branch($0, of: pin) }.filter { !$0.isEmpty }).count > 1
    }
    return places.filter { place in
      !removed.contains { staged in
        samePin(place, staged)
          || place.lat == nil && label(place, of: staged.place) && !otherBranches(place, staged.place)
      }
    }
  }

  public static func write(
    _ removed: [StagedPin],
    isolation: isolated (any Actor)? = #isolation,
    list: () async throws -> SavePlaces?,
    save: ([EditablePlace], String) async throws -> Void
  ) async -> Bool {
    for _ in 0..<2 where !Task.isCancelled {
      do {
        guard let current = try await list(), current.ready else { continue }
        let places = kept(current.places, removing: removed)
        if places == current.places { return true }
        try await save(places, current.version)
        return true
      } catch {}
    }
    return false
  }

  private static func branch(_ entry: EditablePlace, of removed: EditablePlace) -> String {
    let area = split(entry.name.lowercased()).area
    guard let city = removed.city else { return area }
    if key(area) == key(city) { return "" }
    return withoutCitySuffix(area, city) ?? area
  }

  private static func label(_ entry: EditablePlace, of removed: EditablePlace) -> Bool {
    let place = split(entry.name.lowercased())
    let pin = split(removed.name.lowercased())
    guard place.name == pin.name else { return false }
    func inPinCity(_ city: String?) -> Bool {
      guard let city else { return false }
      return removed.city.map { key(city) == key($0) } ?? true
    }
    let area = removed.city.flatMap { withoutCitySuffix(place.area, $0) }
    if !pin.area.isEmpty {
      if let city = entry.city, let pinCity = removed.city, key(city) != key(pinCity) { return false }
      return pin.area == (area ?? place.area)
    }
    return inPinCity(entry.city) || removed.city != nil && (area != nil || inPinCity(place.area.isEmpty ? nil : place.area))
  }

  private static func split(_ value: String) -> (name: String, area: String) {
    let parts = value.split(separator: ",", omittingEmptySubsequences: false)
    let area = parts.dropFirst().joined(separator: ",")
    return (parts[0].trimmingCharacters(in: .whitespaces), area.trimmingCharacters(in: .whitespaces))
  }

  private static func withoutCitySuffix(_ place: String, _ city: String) -> String? {
    let suffix = city.trimmingCharacters(in: .whitespaces).lowercased()
    guard !suffix.isEmpty, place.lowercased().hasSuffix(suffix) else { return nil }
    let head = String(place.dropLast(suffix.count)).replacingOccurrences(of: "\\s+$", with: "", options: .regularExpression)
    guard head.hasSuffix(",") else { return nil }
    let name = head.dropLast().trimmingCharacters(in: .whitespaces)
    return name.isEmpty ? nil : name
  }

  private static func key(_ value: String) -> String {
    value.split(whereSeparator: \.isWhitespace).joined(separator: " ").lowercased()
  }
}
