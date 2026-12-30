import Foundation
import ShelvrInbox

public enum SaveSpotReveal: Equatable, Sendable {
  case finding, map
  case spots([String], [EditablePlace], unplaced: [EditablePlace])

  public enum PlaceList: Equatable, Sendable {
    case loading, loaded([EditablePlace]), failed([EditablePlace])

    public var places: [EditablePlace] {
      switch self {
      case .loading: []
      case .loaded(let places), .failed(let places): places
      }
    }

    public var failed: Bool { if case .failed = self { true } else { false } }
  }

  static let patience: TimeInterval = 25

  public static func reveal(save: LibrarySave?, loaded: Bool, waited: TimeInterval, readyFor: TimeInterval,
    names: PlaceList, latched: [String]?) -> Self {
    let shown = result(save: save, loaded: loaded, waited: waited, readyFor: readyFor, unmapped: unmapped(names.places))
    let waiting = names == .loading && waited < patience
    if case .spots = shown, !waiting { return shown }
    if names.failed, save?.status == "ready", case .map = shown, let cities = save?.cities, !cities.isEmpty {
      return .spots(cities, [], unplaced: [])
    }
    return latched.map { .spots($0, [], unplaced: []) } ?? (waiting ? .finding : shown)
  }

  public static func result(save: LibrarySave?, loaded: Bool, waited: TimeInterval, readyFor: TimeInterval,
    unmapped: [String] = []) -> Self {
    guard let save else { return loaded || waited >= patience ? .map : .finding }
    if save.status == "failed" || save.status == "unavailable" { return .map }
    guard save.status == "ready" else { return waited >= patience ? .map : .finding }
    let single = (save.cities ?? []).count <= 1
    let only = single ? save.cities?.first : nil
    let mapped = distinct(pins: (save.placePins ?? []).filter(pinned), fallback: only)
    let pins = mapped.filter { $0.city != nil || single }
    let unplaced = single ? [] : mapped.filter { $0.city == nil }
    var named = [String](), counts = [String: Int]()
    for city in pins.compactMap(\.city) {
      if counts[key(city)] == nil { named.append(city) }
      counts[key(city), default: 0] += 1
    }
    let ranked = named.enumerated().sorted { a, b in
      (counts[key(a.element)] ?? 0, b.offset) > (counts[key(b.element)] ?? 0, a.offset)
    }.map(\.element)
    let cities = ranked.isEmpty ? distinct(save.cities ?? []) : ranked
    guard !cities.isEmpty, !pins.isEmpty || !unplaced.isEmpty else {
      if (save.cities ?? []).isEmpty { return .map }
      guard readyFor >= 10 else { return .finding }
      return unmapped.isEmpty ? .map : .spots(cities, [], unplaced: [])
    }
    func rank(_ pin: EditablePlace) -> Int { pin.city.flatMap { city in ranked.firstIndex { key($0) == key(city) } } ?? 0 }
    let ordered = pins.enumerated().sorted { (rank($0.element), $0.offset) < (rank($1.element), $1.offset) }.map(\.element)
    return .spots(cities, ordered, unplaced: unplaced)
  }

  public static func unmappedRows(_ places: [EditablePlace]) -> [Bool] {
    let onMap = Set(places.filter(pinned).map { SpotName.key($0.name) })
    return places.map { !pinned($0) && !onMap.contains(SpotName.key($0.name)) }
  }

  public static func unmappedRow(named name: String, in places: [EditablePlace]) -> Int? {
    zip(places, unmappedRows(places)).enumerated().first { $0.element.1 && $0.element.0.name == name }?.offset
  }

  public static func unmapped(_ places: [EditablePlace]) -> [String] {
    var seen = Set<String>()
    return zip(places, unmappedRows(places)).filter(\.1).map(\.0.name).filter { seen.insert(SpotName.key($0)).inserted }
  }

  private static func pinned(_ place: EditablePlace) -> Bool { place.lat != nil && place.lng != nil }

  public static func city(of pin: EditablePlace, in cities: [String]) -> String? {
    guard let city = pin.city else { return cities.count == 1 ? cities.first : nil }
    return cities.first { key($0) == key(city) }
  }

  public static func overview(itemID: String, kept pins: [EditablePlace], cities: [String], around chosen: EditablePlace?) -> MapFocus? {
    let home = chosen.flatMap { city(of: $0, in: cities) } ?? pins.lazy.compactMap { city(of: $0, in: cities) }.first
    return MapFocus(itemID: itemID, overview: pins.filter { pin in home.map { city(of: pin, in: cities) == $0 } ?? true })
  }

  public enum Arrival: Equatable, Sendable {
    case open, park(AppLink), ignore
  }

  public static func arrival(of link: AppLink, over path: [AppLink], returnedTo: [AppLink]?, sameTab: Bool = true,
    sheetOpen: Bool = false) -> Arrival {
    if path.contains(where: { $0.path == link.path }) { return .ignore }
    let reviewing = path.contains { ["spots", "edit-save-places"].contains($0.path.first) }
    return sameTab && !sheetOpen && (path.isEmpty || (path == returnedTo && !reviewing)) ? .open : .park(AppLink(path: link.path, query: []))
  }

  public static func merge(_ link: AppLink, into pending: AppLink?) -> AppLink {
    guard let pending, fromShare(pending), fromShare(link), let id = link.path.last else { return link }
    return AppLink(path: pending.path, query: pending.query + [URLQueryItem(name: "also", value: id)] + link.query.filter { $0.name == "also" })
  }

  public static func arrive(_ link: AppLink, over path: [AppLink], returnedTo: [AppLink]?, sameTab: Bool = true,
    sheetOpen: Bool = false, parked: [AppLink])
    -> (open: AppLink?, parked: [AppLink]) {
    let reveal = AppLink(path: link.path, query: link.query.filter { $0.name != "also" })
    let earlier = link.query.filter { $0.name == "also" }.compactMap(\.value).map { AppLink(path: ["spots", $0], query: []) }
    var open: AppLink?, queue = parked
    switch arrival(of: reveal, over: path, returnedTo: returnedTo, sameTab: sameTab, sheetOpen: sheetOpen) {
    case .open: open = reveal
    case let .park(waiting): queue.append(waiting)
    case .ignore: break
    }
    var seen = Set((open.map { [$0] } ?? path).map(\.path))
    return (open, (queue + earlier).filter { seen.insert($0.path).inserted })
  }

  public static func afterPaste(_ id: String) -> AppLink {
    AppLink(path: ["spots", id], query: [URLQueryItem(name: "source", value: "paste")])
  }

  public static func landing(on id: String, after reveal: AppLink) -> AppLink {
    .item(id, from: reveal == afterPaste(id) ? "reveal" : nil)
  }

  public static func openedByPerson(from source: String?) -> Bool { source != "reveal" }

  public static func fromShare(_ link: AppLink) -> Bool {
    link.path.count == 2 && link.path.first == "spots" && link.query.contains { $0.name == "source" && $0.value == "share" }
  }

  public enum Lookup: Equatable, Sendable { case open, wait, skip }

  public static func lookup(_ save: LibrarySave?, unmapped: [String] = []) -> Lookup {
    guard let save, save.status != "failed", save.status != "unavailable" else { return .skip }
    guard save.status == "ready" else { return .open }
    switch result(save: save, loaded: true, waited: 0, readyFor: 0) {
    case .spots: return .open
    case .finding: return unmapped.isEmpty ? .wait : .open
    case .map: return .skip
    }
  }

  public static func skipReason(save: LibrarySave?, loaded: Bool, waited: TimeInterval) -> String {
    guard let save else { return loaded ? "missing" : "timeout" }
    if save.status == "failed" || save.status == "unavailable" { return "failed" }
    return save.status == "ready" ? "no_place" : "timeout"
  }

  private static func distinct(_ cities: [String]) -> [String] {
    var seen = Set<String>()
    return cities.filter { seen.insert(key($0)).inserted }
  }

  public static func cardID(_ pin: EditablePlace) -> [String] {
    [pin.name, pin.city.map(key) ?? "", pin.appleId ?? "", "\(pin.lat ?? 0)", "\(pin.lng ?? 0)"]
  }

  private static func distinct(pins: [EditablePlace], fallback only: String?) -> [EditablePlace] {
    var kept = [EditablePlace](), placed = [Bool](), at = [[String]: Int]()
    for original in pins {
      var pin = original
      pin.city = pin.city ?? only
      let id = pin.appleId.map { ["apple", $0] } ?? cardID(pin)
      if let index = at[id] {
        if !placed[index], let city = original.city {
          if kept[index].city.map(key) != key(city) { kept[index] = pin }
          placed[index] = true
        }
      } else {
        at[id] = kept.count
        kept.append(pin)
        placed.append(original.city != nil)
      }
    }
    return kept
  }

  private static func key(_ value: String) -> String {
    value.split(whereSeparator: \.isWhitespace).joined(separator: " ").lowercased()
  }
}
