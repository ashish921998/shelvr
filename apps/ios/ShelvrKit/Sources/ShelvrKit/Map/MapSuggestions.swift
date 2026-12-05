import Foundation

extension MapPlace {
  public static func suggestions(saved: [Self], visits: [MapVisit], city: String?, limit: Int = 3) -> [Self] {
    let cityKey = PassportSection.cityKey(city)
    guard !cityKey.isEmpty else { return [] }
    let local = saved.filter { PassportSection.cityKey($0.city) == cityKey }
    let visited = MapVisit.visitedIDs(visits, among: saved)
    let wanted = local.filter { !visited.contains($0.id) }
    let went = local.filter { visited.contains($0.id) }
    var venues = Set<String>()
    let unique = (wanted + went).filter { place in
      let keys = [place.appleId, key(place.name)].compactMap { $0 }
      guard !keys.contains(where: venues.contains) else { return false }
      venues.formUnion(keys)
      return true
    }
    return Array(unique.prefix(limit))
  }
}
