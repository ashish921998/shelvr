import Foundation

public enum SaveSpotReveal: Equatable, Sendable {
  case finding, map
  case spots([String], [EditablePlace])

  public static func result(save: LibrarySave?, loaded: Bool, waited: TimeInterval, readyFor: TimeInterval) -> Self {
    guard let save else { return loaded || waited >= 25 ? .map : .finding }
    if save.status == "failed" || save.status == "unavailable" { return .map }
    guard save.status == "ready" else { return waited >= 25 ? .map : .finding }
    let single = (save.cities ?? []).count <= 1
    let pins = (save.placePins ?? []).filter { $0.lat != nil && $0.lng != nil && !address($0.name) && ($0.city != nil || single) }
    var named = [String](), counts = [String: Int]()
    for city in pins.compactMap(\.city) {
      if counts[key(city)] == nil { named.append(city) }
      counts[key(city), default: 0] += 1
    }
    let ranked = named.enumerated().sorted { a, b in
      (counts[key(a.element)] ?? 0, b.offset) > (counts[key(b.element)] ?? 0, a.offset)
    }.map(\.element)
    let cities = ranked.isEmpty ? distinct(save.cities ?? []) : ranked
    guard !cities.isEmpty, !pins.isEmpty else { return (save.cities ?? []).isEmpty || readyFor >= 10 ? .map : .finding }
    func rank(_ pin: EditablePlace) -> Int { pin.city.flatMap { city in ranked.firstIndex { key($0) == key(city) } } ?? 0 }
    let ordered = pins.enumerated().sorted { (rank($0.element), $0.offset) < (rank($1.element), $1.offset) }.map(\.element)
    return .spots(cities, ordered)
  }

  public static func city(of pin: EditablePlace?, in cities: [String]) -> String? {
    pin?.city.flatMap { city in cities.first { key($0) == key(city) } } ?? cities.first
  }

  public static func worthOpening(_ save: LibrarySave?) -> Bool {
    guard let save, save.status != "failed", save.status != "unavailable" else { return false }
    guard save.status == "ready" else { return true }
    if case .spots = result(save: save, loaded: true, waited: 0, readyFor: .infinity) { return true }
    return false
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
