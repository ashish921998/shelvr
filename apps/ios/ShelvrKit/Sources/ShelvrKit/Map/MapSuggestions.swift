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
    return Array((wanted + went).filter { venues.insert($0.appleId ?? key($0.name)).inserted }.prefix(limit))
  }
}
