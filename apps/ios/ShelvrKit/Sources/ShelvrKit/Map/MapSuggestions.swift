import Foundation

extension MapPlace {
  public static func suggestions(saved: [Self], visits: [MapVisit], city: String?, limit: Int = 3) -> [Self] {
    let cityKey = PassportSection.cityKey(city)
    guard !cityKey.isEmpty else { return [] }
    let local = saved.filter { PassportSection.cityKey($0.city) == cityKey }
    let visited = MapVisit.visitedIDs(visits, among: local)
    var venues = Set<String>()
    let unique = local.filter { venues.insert($0.appleId ?? key($0.name)).inserted }
    let wanted = unique.filter { !visited.contains($0.id) }
    let went = unique.filter { visited.contains($0.id) }
    return Array((wanted + went).prefix(limit))
  }
}
