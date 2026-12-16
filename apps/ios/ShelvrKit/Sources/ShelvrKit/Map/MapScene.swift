import Foundation

public enum WentFilter: Equatable, Hashable, Sendable {
  case all, want, went
}

public struct MapFilters: Equatable, Sendable {
  public var went: WentFilter
  public var kinds: Set<PlaceKind>
  public var search: String

  public init(went: WentFilter = .all, kinds: Set<PlaceKind> = [], search: String = "") {
    self.went = went
    self.kinds = kinds
    self.search = search
  }

  public var hasSearch: Bool { !search.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
  var isActive: Bool { went != .all || !kinds.isEmpty || hasSearch }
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

  public var showsWentSwitch: Bool { !visited.isEmpty }

  public init(saved: [MapPlace]?, discover: [MapPlace], visits: [MapVisit], filters: MapFilters,
    catalog: [MapPlace] = [], city: String? = nil, starter: [MapPlace] = []) {
    let own = saved ?? []
    let starters = saved?.isEmpty == true ? MapPlace.starters(starter, besides: discover + catalog) : []
    let visited = MapVisit.visitedIDs(visits, among: own)
    var effective = filters
    if visited.isEmpty { effective.went = .all }

    let allPlaces = effective.went == .all
    let entries = MapPlace.combined(saved: own, discover: allPlaces ? starters + discover : [])
    let scoped = entries.filter { allPlaces || visited.contains($0.id) == (effective.went == .went) }
    let matching = MapPlace.search(scoped, catalog: allPlaces ? catalog : [], query: effective.search)
    let visible = matching.filter { place in
      effective.kinds.isEmpty || !effective.kinds.isDisjoint(with: place.kinds)
    }

    self.filters = effective
    self.starters = allPlaces ? starters : []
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
