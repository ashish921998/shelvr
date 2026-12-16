import Combine
import ConvexMobile
import Foundation

public struct EveningStop: Decodable, Sendable {
  public let slot: String
  public let source: String
  public let itemId: String?
  public let name: String
  public let lat: Double
  public let lng: Double
  public let appleId: String?
  public let area: String?
  public let why: String?
  public private(set) var category: String? = nil

  private var words: [Substring] {
    name.folding(options: [.diacriticInsensitive, .widthInsensitive], locale: Locale(identifier: "en_US_POSIX"))
      .lowercased().filter { !"'’ʼ".contains($0) }.split { !$0.isLetter && !$0.isNumber }
  }

  func pairs(with other: Self) -> Bool {
    let distance = PlaceIdentity.km(lat, lng, other.lat, other.lng)
    guard slot != other.slot, source != "suggested" || other.source != "suggested", distance <= 1.5 else { return false }
    if let appleId, let theirs = other.appleId { return appleId != theirs }
    if distance > 0.3 { return true }
    if CityPlace.key(name) == CityPlace.key(other.name) { return false }
    let (short, long) = words.count <= other.words.count ? (words, other.words) : (other.words, words)
    guard !short.isEmpty else { return true }
    return !(0...(long.count - short.count)).contains { index in long[index...].starts(with: short) }
  }
}

public struct Evening: Decodable, Hashable, Sendable {
  public var first: Int
  public var second: Int
}

public struct CityDate: Decodable, Sendable {
  public let status: String
  public let city: String
  public let kind: String
  public let stops: [EveningStop]
  public let evenings: [Evening]

  public func nextRound(_ tried: Set<Int>, from current: Int, to next: Int) -> Set<Int> {
    let shown = tried.union([current])
    return shown.contains(next) ? [] : shown
  }

  public func swap(_ evening: Evening, first: Bool, tried: Set<Int>) -> Evening? {
    let keptIndex = first ? evening.second : evening.first
    let currentIndex = first ? evening.first : evening.second
    guard stops.indices.contains(keptIndex) else { return nil }
    let kept = stops[keptIndex]
    let options = stops.indices.filter {
      $0 != currentIndex && stops[$0].slot == (first ? "first" : "second") && stops[$0].pairs(with: kept)
    }.sorted { a, b in
      let da = PlaceIdentity.km(stops[a].lat, stops[a].lng, kept.lat, kept.lng)
      let db = PlaceIdentity.km(stops[b].lat, stops[b].lng, kept.lat, kept.lng)
      return da == db ? a < b : da < db
    }
    guard let next = options.first(where: { !tried.contains($0) }) ?? options.first else { return nil }
    return Evening(first: first ? next : evening.first, second: first ? evening.second : next)
  }
}

public struct TripPlanResult: Decodable, Sendable {
  public let tripId: String?
  public let saves: Int
  public let suggested: Int
}

public struct CityTrip: Decodable, Sendable {
  public struct Stop: Decodable, Identifiable, Sendable {
    public let _id: String
    public let appleId: String?
    public let name: String
    public let area: String?
    public let why: String?
    public let time: String?
    public let note: String?
    public let lat: Double
    public let lng: Double
    public let source: String?
    public let itemId: String?
    public let category: String?
    public let slot: String?
    public let minutes: Int?
    public var id: String { _id }
  }

  public struct Stay: Decodable, Sendable {
    public let name: String
    public let lat: Double?
    public let lng: Double?
  }

  public let name: String?
  public let listId: String?
  public let cover: String?
  public let stay: Stay?
  public let dayStarts: [String?]?
  public let startDate: String?
  public var startDay: PlanDay? { startDate.flatMap(PlanDay.init) }
  public let city: String
  public let days: [[Stop]]
  public let unplanned: [Stop]
}

extension Backend {
  public func planDate(city: String, kind: String, locale: String, listID: String? = nil, firstSpot: DateStart? = nil) async throws -> CityDate {
    var args: [String: ConvexEncodable?] = ["city": city, "kind": kind, "locale": locale]
    if let listID { args["listId"] = listID }
    if let firstSpot { args["firstSpot"] = firstSpot }
    return try await client.action("datePlans:makeDatePlan", with: args)
  }

  public func planTrip(city: String, days: Int, pace: String, interests: [String], start: String?, stay: TripSetup.Stay?, locale: String, listID: String?) async throws -> TripPlanResult {
    var args: [String: ConvexEncodable?] = ["city": city, "days": Double(days), "pace": pace,
      "interests": interests.map { $0 as ConvexEncodable? }, "locale": locale]
    if let start { args["startDate"] = start }
    if let stay {
      args["stay"] = stay.name
      if let point = stay.point { args["stayAt"] = ["lat": point.lat, "lng": point.lng] as [String: ConvexEncodable?] }
    }
    if let listID { args["listId"] = listID }
    return try await client.action("tripPlanner:createTripPlan", with: args)
  }

  public func shareTrip(_ id: String) async throws -> URL {
    let token: String = try await client.mutation("tripShares:createShare", with: ["tripId": id])
    guard let url = tripShareURL(token: token) else { throw URLError(.badURL) }
    return url
  }

  public func tripShareURL(token: String) -> URL? {
    SiriRevocations.site(for: environment.convexURL)?.appending(components: "trip", "shared", token)
  }

  public func cityTrip(_ id: String, sharedOnly: Bool = false) -> some AsyncSequence<CityTrip?, any Error> {
    let query = sharedOnly ? "tripPlannerData:getSharedTripPlan" : "tripPlannerData:getTripPlan"
    return self.query(query, with: ["tripId": id], as: CityTrip?.self)
  }
}
