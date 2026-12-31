import Combine
import ConvexMobile
import Foundation
import Observation

public struct DateStart: Codable, ConvexEncodable, Hashable, Sendable {
  public let name: String
  public let lat: Double
  public let lng: Double
  public let appleId: String?

  public init(place: MapPlace) {
    self.init(name: place.name, lat: place.lat, lng: place.lng, appleId: place.appleId)
  }

  init(name: String, lat: Double, lng: Double, appleId: String?) {
    self.name = name
    self.lat = lat
    self.lng = lng
    self.appleId = appleId
  }

  var queryItems: [URLQueryItem] {
    [URLQueryItem(name: "first", value: name), URLQueryItem(name: "firstLat", value: "\(lat)"),
      URLQueryItem(name: "firstLng", value: "\(lng)")] + (appleId.map { [URLQueryItem(name: "firstApple", value: $0)] } ?? [])
  }

  public func matching(in starts: [DateStart]?) -> DateStart? {
    guard let starts else { return self }
    if let appleId, let same = starts.first(where: { $0.appleId == appleId }) { return same }
    let key = PlaceIdentity.key(name)
    func km(_ start: DateStart) -> Double { PlaceIdentity.km(lat, lng, start.lat, start.lng) }
    return starts.filter { (appleId == nil || $0.appleId == nil) && PlaceIdentity.key($0.name) == key && km($0) <= 0.3 }
      .min { km($0) < km($1) }
  }
}

public struct TripInclude: Hashable, Sendable {
  public let itemID: String
  public let name: String
  public let lat: Double?
  public let lng: Double?

  public init?(place: MapPlace) {
    guard case let .saved(itemID) = place.source else { return nil }
    self.init(itemID: itemID, name: place.name, lat: place.lat, lng: place.lng)
  }

  init?(itemID: String, name: String, lat: Double? = nil, lng: Double? = nil) {
    let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !itemID.isEmpty, !name.isEmpty else { return nil }
    self.itemID = itemID
    self.name = name
    if let lat, let lng, (-90...90).contains(lat), (-180...180).contains(lng) {
      self.lat = lat
      self.lng = lng
    } else {
      self.lat = nil
      self.lng = nil
    }
  }

  var arguments: [String: ConvexEncodable?] {
    var args: [String: ConvexEncodable?] = ["itemId": itemID, "name": name]
    if let lat, let lng {
      args["lat"] = lat
      args["lng"] = lng
    }
    return args
  }

  var queryItems: [URLQueryItem] {
    [URLQueryItem(name: "includeItem", value: itemID), URLQueryItem(name: "includeName", value: name)]
      + (lat.flatMap { lat in lng.map { [URLQueryItem(name: "includeLat", value: "\(lat)"), URLQueryItem(name: "includeLng", value: "\($0)")] } } ?? [])
  }
}

public struct CuratedCity: Decodable, Equatable, Sendable {
  public let open: Bool
  public let city: String?

  public func adds(to cities: [String]) -> String? {
    guard open, let city, !cities.contains(where: { PassportSection.cityKey($0) == PassportSection.cityKey(city) }) else { return nil }
    return city
  }
}

public enum GoOutCities {
  public static func withoutChoosing(saved: [String], search: CuratedCity?) -> String? {
    guard let search, !search.open, saved.count == 1 else { return nil }
    return saved.first
  }

  public static func start(inView: String?, saved: [String]?, search: CuratedCity?) -> String? {
    guard let inView, search?.open == true else { return inView }
    guard let saved else { return nil }
    return saved.count == 1 && PassportSection.cityKey(inView) == PassportSection.cityKey(saved[0]) ? nil : inView
  }

  public enum Matches: Equatable, Sendable {
    case loading, failed, none
    case cities(added: String?, saved: [String])
  }

  public static func matches(_ name: String, saved: [String], found: CuratedCity?, answered: String, failed: String?) -> Matches {
    let added = name.isEmpty || answered != name ? nil : found?.adds(to: saved)
    if added != nil || !saved.isEmpty { return .cities(added: added, saved: saved) }
    if answered == name { return .none }
    return failed == name ? .failed : .loading
  }
}

@MainActor @Observable
public final class GoOutLookup {
  public private(set) var search: CuratedCity?
  public private(set) var saved: [String]?
  public private(set) var searchAttempt = 0
  public private(set) var savedAttempt = 0
  private var searchFailed = false
  private var savedFailed = false

  public init() {}

  public func start(inView city: String?) -> String? {
    if searchFailed { searchAttempt += 1 }
    if savedFailed { savedAttempt += 1 }
    return GoOutCities.start(inView: city, saved: saved, search: search)
  }

  public func followSearch(_ results: some AsyncSequence<CuratedCity, any Error>) async {
    do {
      for try await found in results {
        try Task.checkCancellation()
        search = found
        searchFailed = false
      }
    } catch { if !Task.isCancelled { searchFailed = true } }
  }

  public func followSaved(_ results: some AsyncSequence<Fetched<[LibraryCity]>, any Error>) async {
    do {
      for try await listed in results {
        try Task.checkCancellation()
        if listed.cached, savedFailed { continue }
        saved = listed.value.withPlaces.map(\.city)
        savedFailed = false
      }
    } catch {
      if !Task.isCancelled {
        saved = nil
        savedFailed = true
      }
    }
  }
}

public enum DateKinds: Equatable, Sendable {
  case loading, only([String]), all

  public func offers(_ kind: String) -> Bool {
    switch self {
    case .loading: false
    case .all: true
    case let .only(kinds): kind == "surprise" ? kinds.count > 1 : kinds.contains(kind)
    }
  }

  @MainActor public static func watch(_ results: some AsyncSequence<[String], any Error>, update: (Self) -> Void) async {
    update(.loading)
    var answered = false
    do { for try await kinds in results { answered = true; update(.only(kinds)) } }
    catch { if !Task.isCancelled, !answered { update(.all) } }
  }
}

extension Backend {
  public func dateStarts(city: String, listID: String?) -> some AsyncSequence<[DateStart], any Error> {
    var args: [String: ConvexEncodable?] = ["city": city]
    if let listID { args["listId"] = listID }
    return query(listID == nil ? "datePlanData:listDateStarts" : "sharedLists:listDateStarts", with: args, as: [DateStart].self)
  }

  public func dateKinds(city: String) -> some AsyncSequence<[String], any Error> {
    query("datePlanData:listDateKinds", with: ["city": city, "curated": true], as: [String].self)
  }

  public func curatedCity(named name: String) -> some AsyncSequence<CuratedCity, any Error> {
    query("datePlanData:curatedCity", with: ["name": name], as: CuratedCity.self)
  }
}
