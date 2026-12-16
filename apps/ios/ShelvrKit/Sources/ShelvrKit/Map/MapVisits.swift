import Foundation

public struct MapVisit: Decodable, Sendable {
  public struct Spot: Decodable, Sendable {
    let lat, lng: Double
    let appleId: String?
  }
  let key: String
  let name: String?
  let spots: [Spot]?

  static func visitedIDs(_ visits: [Self], among saved: [MapPlace], in scope: MapScope) -> Set<String> {
    visitedIDs(visits, among: saved).intersection(scope.places(in: saved).map(\.id))
  }

  public static func visitedIDs(_ visits: [Self], among pins: [MapPlace]) -> Set<String> {
    var names = Set<String>(), appleIDs = Set<String>(), visited = Set<String>()
    var scoped: [String: [Spot]] = [:]
    let groups = Dictionary(grouping: pins) { PlaceIdentity.key($0.name) }
    for visit in visits {
      let key = visit.key
      guard let spots = visit.spots else { names.insert(key); continue }
      for candidate in Set([key, visit.name.map(bareKey) ?? key]) where !candidate.isEmpty {
        scoped[candidate, default: []] += spots
      }
      for spot in spots {
        if let id = spot.appleId { appleIDs.insert(id); continue }
        var distance = Double.infinity
        var nearest: MapPlace?
        for pin in groups[key] ?? [] {
          let km = PlaceIdentity.km(spot.lat, spot.lng, pin.lat, pin.lng)
          if km <= 0.3 && km < distance { distance = km; nearest = pin }
        }
        if let nearest { visited.insert(nearest.id) }
      }
    }
    for pin in pins {
      let key = PlaceIdentity.key(pin.name)
      if names.contains(key) || pin.appleId.map(appleIDs.contains) == true {
        visited.insert(pin.id)
      } else if [key, bareKey(pin.name)].contains(where: { candidate in
        scoped[candidate]?.contains {
          $0.lat == pin.lat && $0.lng == pin.lng &&
            ($0.appleId == nil || pin.appleId == nil || $0.appleId == pin.appleId)
        } == true
      }) {
        visited.insert(pin.id)
      }
    }
    return visited
  }

  public static func isVisited(_ place: MapPlace, _ visits: [Self], among candidates: [MapPlace]) -> Bool {
    let venue = place.sameVenue(in: candidates)
    let scope = venue == nil ? candidates + [place] : candidates
    return visitedIDs(visits, among: scope).contains((venue ?? place).id)
  }

  private static func bareKey(_ name: String) -> String {
    PlaceIdentity.key(String(name.prefix(while: { $0 != "," })))
  }
}

extension MapPlace {
  public func sameVenue(in candidates: [MapPlace]) -> MapPlace? {
    let key = PlaceIdentity.key(name)
    return candidates.filter { other in
      if other.id == id { return true }
      if let appleId, let otherID = other.appleId { return appleId == otherID }
      return PlaceIdentity.key(other.name) == key && PlaceIdentity.km(lat, lng, other.lat, other.lng) <= 0.3
    }.min { PlaceIdentity.km(lat, lng, $0.lat, $0.lng) < PlaceIdentity.km(lat, lng, $1.lat, $1.lng) }
  }
}
