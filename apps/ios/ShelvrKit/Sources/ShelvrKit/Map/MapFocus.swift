import Foundation

public struct MapFocus: Hashable, Sendable {
  public let places: [MapPlace]
  public let opensSheet: Bool
  public var place: MapPlace { places[0] }
  public var overviewItemID: String? {
    guard !opensSheet, case let .saved(itemID) = place.source else { return nil }
    return itemID
  }

  public init?(itemID: String, pin: EditablePlace) {
    guard let place = MapPlace.saved(itemID: itemID, pin: pin) else { return nil }
    places = [place]
    opensSheet = true
  }

  public init?(itemID: String, overview pins: [EditablePlace]) {
    let places = pins.compactMap { MapPlace.saved(itemID: itemID, pin: $0) }
    guard !places.isEmpty else { return nil }
    self.places = places
    opensSheet = false
  }

  public enum Target: Hashable, Sendable {
    case pin(label: String, sheet: MapPlace)
    case area(MapPlace)
    case overview(labels: [String], places: [MapPlace])

    public var matchedEveryPlace: Bool {
      switch self {
      case .pin: true
      case .area: false
      case let .overview(labels, places): labels.count == places.count
      }
    }
  }

  public func target(in saved: [MapPlace]) -> Target {
    guard opensSheet else { return .overview(labels: places.compactMap { Self.label(of: $0, in: saved) }, places: places) }
    return Self.label(of: place, in: saved).map { .pin(label: $0, sheet: place) } ?? .area(place)
  }

  public func scope(in saved: [MapPlace]) -> MapScope? {
    overviewItemID.map { heldByAnotherSave(in: saved) ? .all : .save($0) }
  }

  func heldByAnotherSave(in saved: [MapPlace]) -> Bool {
    guard saved.contains(where: { $0.source == place.source }) else { return false }
    return places.contains { place in
      if let label = Self.label(of: place, in: saved) { return saved.first { $0.id == label }?.source != place.source }
      let key = PlaceIdentity.key(place.name)
      return saved.contains { row in
        row.source != place.source && PlaceIdentity.key(row.name) == key
          && (row.appleId == nil || place.appleId == nil || row.appleId == place.appleId)
          && PlaceIdentity.km(row.lat, row.lng, place.lat, place.lng) <= 0.3
      }
    }
  }

  public func reshows(after shown: Target, in saved: [MapPlace]) -> Bool {
    switch (shown, target(in: saved)) {
    case (.area, .pin): true
    case let (.overview(before, _), .overview(after, _)): !Set(after).isSubset(of: before)
    default: false
    }
  }

  private static func label(of place: MapPlace, in saved: [MapPlace]) -> String? {
    let key = PlaceIdentity.key(place.name)
    let own = saved.filter {
      $0.source == place.source && PlaceIdentity.key($0.name) == key && $0.lat == place.lat && $0.lng == place.lng
    }
    let apple = place.appleId.map { id in saved.filter { $0.isSaved && $0.appleId == id } } ?? []
    let labels = Set((own.isEmpty ? apple : own).map(\.id))
    return labels.count == 1 ? labels.first : nil
  }
}

extension MapFilters {
  public func showing(_ label: String, saved: [MapPlace], visits: [MapVisit]) -> MapFilters {
    showing([label], saved: saved, visits: visits)
  }

  public func showing(_ labels: [String], in scope: MapScope, saved: [MapPlace], visits: [MapVisit]) -> MapFilters {
    let next = showing(labels, saved: saved, visits: visits)
    let scoped = next.scoped(scope)
    let requested = Set(labels)
    if next.went == .all, next.kinds.isEmpty, next.search.isEmpty {
      return requested.isSubset(of: scope.revealable(in: saved).lazy.map(\.id)) ? scoped : next
    }
    let visible = MapScene(saved: saved, discover: [], visits: visits, filters: scoped).visible
    return requested.isSubset(of: visible.lazy.map(\.id)) ? scoped : next
  }

  public func keepingScope(of review: MapFocus, saved: [MapPlace]) -> MapFilters {
    guard let itemID = review.overviewItemID, scope == .save(itemID), review.heldByAnotherSave(in: saved) else { return self }
    var next = self
    next.scope = .all
    return next
  }

  public func showing(_ labels: [String], saved: [MapPlace], visits: [MapVisit]) -> MapFilters {
    guard self != MapFilters(), !labels.isEmpty else { return self }
    let requested = Set(labels)
    var targets = saved.filter { requested.contains($0.id) }
    let ids = Set(targets.map(\.id))
    guard !ids.isEmpty else { return self }
    var next = self
    if scope != .all, scope != .mine {
      let scoped = scope.revealable(in: saved).filter { requested.contains($0.id) }
      if ids.isSubset(of: scoped.map(\.id)) { targets = scoped }
      else { next.scope = .all }
    }
    if !kinds.isEmpty {
      let matching = targets.filter { !kinds.isDisjoint(with: $0.kinds) }
      if ids.isSubset(of: matching.map(\.id)) { targets = matching }
      else { next.kinds = [] }
    }
    if !search.isEmpty, !ids.isSubset(of: MapPlace.search(targets, query: search).map(\.id)) { next.search = "" }
    if went != .all, !visits.isEmpty {
      let visited = MapVisit.visitedIDs(visits, among: saved)
      if !visited.isEmpty, ids.contains(where: { visited.contains($0) != (went == .went) }) { next.went = .all }
    }
    return next
  }
}

private extension MapScope {
  func revealable(in saved: [MapPlace]) -> [MapPlace] {
    if self == .discover { return saved.filter { !$0.isSaved } }
    let scoped = places(in: saved)
    return scoped.isEmpty ? saved : scoped
  }
}
