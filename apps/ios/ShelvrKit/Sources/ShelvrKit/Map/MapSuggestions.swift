import Foundation

extension MapPlace {
  public static func suggestions(saved: [Self], visits: [MapVisit], city: String?, limit: Int = 3) -> [Self] {
    let cityKey = PassportSection.cityKey(city)
    guard !cityKey.isEmpty else { return [] }
    let local = saved.filter { PassportSection.cityKey($0.city) == cityKey }
    let visited = MapVisit.visitedIDs(visits, among: saved)
    let wanted = local.filter { !visited.contains($0.id) }
    let went = local.filter { visited.contains($0.id) }
    var appleIds = Set<String>()
    var names = [String: Bool]()
    let unique = (wanted + went).filter { place in
      let name = PlaceIdentity.key(place.name)
      if let appleId = place.appleId {
        guard !appleIds.contains(appleId), names[name] != true else { return false }
        appleIds.insert(appleId)
      } else if names[name] != nil {
        return false
      }
      names[name] = names[name] == true || place.appleId == nil
      return true
    }
    return Array(unique.prefix(limit))
  }
}
