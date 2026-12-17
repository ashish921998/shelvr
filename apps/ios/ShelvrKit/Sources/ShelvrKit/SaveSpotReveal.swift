import Foundation

public enum SaveSpotReveal: Equatable, Sendable {
  case finding, map
  case spots([String], [EditablePlace], unplaced: [EditablePlace])

  public static func result(save: LibrarySave?, loaded: Bool, waited: TimeInterval, readyFor: TimeInterval,
    unmapped: [String] = []) -> Self {
    guard let save else { return loaded || waited >= 25 ? .map : .finding }
    if save.status == "failed" || save.status == "unavailable" { return .map }
    guard save.status == "ready" else { return waited >= 25 ? .map : .finding }
    let single = (save.cities ?? []).count <= 1
    let only = single ? save.cities?.first : nil
    let mapped = distinct(pins: (save.placePins ?? []).filter { $0.lat != nil && $0.lng != nil && !address($0.name) }, fallback: only)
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

  public static func isUnmapped(_ place: EditablePlace, among places: [EditablePlace]) -> Bool {
    (place.lat == nil || place.lng == nil) && !places.contains { $0.lat != nil && $0.lng != nil && nameKey($0.name) == nameKey(place.name) }
  }

  public static func unmapped(_ places: [EditablePlace]) -> [String] {
    var seen = Set(places.filter { $0.lat != nil && $0.lng != nil }.map { nameKey($0.name) })
    return places.filter { $0.lat == nil || $0.lng == nil }.map(\.name).filter { seen.insert(nameKey($0)).inserted }
  }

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

  public static func arrival(of link: AppLink, over path: [AppLink], returnedTo: [AppLink]?, sameTab: Bool = true) -> Arrival {
    if path.contains(where: { $0.path == link.path }) { return .ignore }
    let reviewing = path.contains { ["spots", "edit-save-places"].contains($0.path.first) }
    return sameTab && (path.isEmpty || (path == returnedTo && !reviewing)) ? .open : .park(AppLink(path: link.path, query: []))
  }

  public static func merge(_ link: AppLink, into pending: AppLink?) -> AppLink {
    guard let pending, fromShare(pending), fromShare(link), let id = link.path.last else { return link }
    return AppLink(path: pending.path, query: pending.query + [URLQueryItem(name: "also", value: id)] + link.query.filter { $0.name == "also" })
  }

  public static func arrive(_ link: AppLink, over path: [AppLink], returnedTo: [AppLink]?, sameTab: Bool = true, parked: [AppLink])
    -> (open: AppLink?, parked: [AppLink]) {
    let reveal = AppLink(path: link.path, query: link.query.filter { $0.name != "also" })
    let earlier = link.query.filter { $0.name == "also" }.compactMap(\.value).map { AppLink(path: ["spots", $0], query: []) }
    var open: AppLink?, queue = parked
    switch arrival(of: reveal, over: path, returnedTo: returnedTo, sameTab: sameTab) {
    case .open: open = reveal
    case let .park(waiting): queue.append(waiting)
    case .ignore: break
    }
    var seen = Set((open.map { [$0] } ?? path).map(\.path))
    return (open, (queue + earlier).filter { seen.insert($0.path).inserted })
  }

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

  private static func nameKey(_ name: String) -> String {
    let folded = name.decomposedStringWithCompatibilityMapping.folding(options: .diacriticInsensitive, locale: nil).lowercased()
    let letters = String(folded.unicodeScalars.filter(CharacterSet.alphanumerics.contains).map(Character.init))
    return letters.isEmpty ? name : letters
  }

  private static func key(_ value: String) -> String {
    value.split(whereSeparator: \.isWhitespace).joined(separator: " ").lowercased()
  }

  private static func address(_ name: String) -> Bool {
    let words = name.decomposedStringWithCompatibilityMapping.folding(options: .diacriticInsensitive, locale: nil)
      .lowercased().filter { !"'’ʼ".contains($0) }.split { !$0.isLetter && !$0.isNumber }.map(String.init)
    guard let first = words.first, let last = words.last, !["burger", "burgers", "cafe", "bar", "restaurant", "bakery"].contains(last) else { return false }
    let prefixes = ["calle", "rue", "via", "strasse"]
    let suffixes = ["street", "st", "road", "rd", "avenue", "ave", "lane", "ln", "boulevard", "blvd", "drive", "dr"]
    let number = name.range(of: "^#?[0-9]", options: .regularExpression) != nil
    return number && words.contains { prefixes.contains($0) || suffixes.contains($0) } || words.count > 2 && prefixes.contains(first)
  }
}
