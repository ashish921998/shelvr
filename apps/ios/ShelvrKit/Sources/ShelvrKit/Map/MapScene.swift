import Foundation

public enum WentFilter: Equatable, Hashable, Sendable {
  case all, want, went
}

public enum MapScope: Hashable, Sendable {
  case all, mine, discover
  case save(String)

  func places(in saved: [MapPlace]) -> [MapPlace] {
    switch self {
    case .all, .mine: saved
    case .discover: []
    case let .save(itemID): saved.filter { $0.source == .saved(itemID: itemID) }
    }
  }
}

public struct MapFilters: Equatable, Sendable {
  public var went: WentFilter
  public var kinds: Set<PlaceKind>
  public var search: String
  public var scope: MapScope

  public init(went: WentFilter = .all, kinds: Set<PlaceKind> = [], search: String = "", scope: MapScope = .all) {
    self.went = went
    self.kinds = kinds
    self.search = search
    self.scope = scope
  }

  public func scoped(_ scope: MapScope) -> MapFilters {
    var next = self
    next.scope = scope
    return next
  }

  public func effective(saved: [MapPlace]?, visits: [MapVisit]) -> MapFilters {
    resolved(saved: saved, visits: visits).filters
  }

  fileprivate func resolved(saved: [MapPlace]?, visits: [MapVisit])
    -> (filters: MapFilters, places: [MapPlace], visited: Set<String>) {
    var next = self
    let all = saved ?? []
    var own = scope.places(in: all)
    if scope != .discover, saved != nil, own.isEmpty {
      next.scope = .all
      own = all
    }
    var visited = own.isEmpty ? [] : MapVisit.visitedIDs(visits, among: all)
    if case .save = next.scope, !visited.isEmpty {
      visited.formIntersection(own.lazy.map(\.id))
    }
    if visited.isEmpty { next.went = .all }
    return (next, own, visited)
  }

  public var showsDiscover: Bool { went == .all && (scope == .all || scope == .discover) }

  public var hasSearch: Bool { !search.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
  var isActive: Bool { went != .all || !kinds.isEmpty || hasSearch || scope != .all }
}

public struct MapScene {
  public let filters: MapFilters
  public let visible: [MapPlace]
  public let chips: [PlaceKind]
  public let chipCounts: [PlaceKind: Int]
  public let cityPlaces: [MapPlace]
  public let visited: Set<String>
  public let opening: [MapPlace]?
  public let starters: [MapPlace]
  public let isEmpty: Bool
  public let showsDiscover: Bool

  public var showsWentSwitch: Bool { !visited.isEmpty }

  public init(saved: [MapPlace]?, discover: [MapPlace], visits: [MapVisit], filters: MapFilters,
    catalog: [MapPlace] = [], city: String? = nil, starter: [MapPlace] = []) {
    let all = saved ?? []
    let starters = saved?.isEmpty == true ? MapPlace.starters(starter, besides: discover + catalog) : []
    let (effective, own, visited) = filters.resolved(saved: saved, visits: visits)

    let allPlaces = effective.went == .all
    let showsDiscover = effective.showsDiscover
    let entries = MapPlace.combined(saved: effective.scope == .discover ? all : own,
      discover: showsDiscover ? starters + discover : [])
    let scoped = entries.filter { allPlaces || visited.contains($0.id) == (effective.went == .went) }
    let suggestions = effective.scope == .discover
      ? MapPlace.suggestions(catalog, besides: all) : catalog
    var matching = MapPlace.search(scoped, catalog: showsDiscover ? suggestions : [], query: effective.search)
    if effective.scope == .discover { matching.removeAll(where: \.isSaved) }
    let visible = matching.filter { place in
      effective.kinds.isEmpty || !effective.kinds.isDisjoint(with: place.kinds)
    }

    self.filters = effective
    self.starters = showsDiscover ? starters : []
    self.showsDiscover = showsDiscover
    self.visited = visited
    self.visible = visible
    self.isEmpty = saved?.isEmpty == true && visible.isEmpty
    let key = city.map { PassportSection.cityKey($0) }
    let local = key.map { key in matching.filter { PassportSection.cityKey($0.city) == key } } ?? matching
    if key == nil {
      self.cityPlaces = []
    } else {
      let localIDs = Set(local.map(\.id))
      let listed = visible.filter { localIDs.contains($0.id) }
      self.cityPlaces = listed.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }
    self.chips = Self.filterKinds(local, selected: effective.kinds)
    self.chipCounts = local.reduce(into: [:]) { counts, place in
      for kind in Set(place.kinds) { counts[kind, default: 0] += 1 }
    }
    self.opening = saved.flatMap { saved in
      if effective.isActive { return visible.isEmpty ? nil : visible }
      if saved.isEmpty, !starter.isEmpty { return starter }
      return Self.busiestCity(in: saved.isEmpty ? discover : saved)
    }
  }

  private static func filterKinds(_ entries: [MapPlace], selected: Set<PlaceKind>) -> [PlaceKind] {
    let order: [PlaceKind] = [.food, .coffee, .activities, .drinks, .dessert, .shopping]
    let available = Set(entries.flatMap(\.kinds)).union(selected)
    return order.filter { available.contains($0) }
  }

  private static func busiestCity(in anchors: [MapPlace]) -> [MapPlace]? {
    guard !anchors.isEmpty else { return nil }
    let groups = Dictionary(grouping: anchors) { ($0.city ?? "").lowercased() }
    let city = anchors.compactMap { $0.city?.lowercased() }.filter { !$0.isEmpty }.max {
      groups[$0, default: []].count < groups[$1, default: []].count
    }
    return city.flatMap { groups[$0] } ?? anchors
  }
}
