import Combine
import CoreLocation
import ConvexMobile
import Foundation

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

  public func matching(in starts: [DateStart]) -> DateStart? {
    if let appleId, let same = starts.first(where: { $0.appleId == appleId }) { return same }
    let key = MapPlace.key(name)
    let here = CLLocation(latitude: lat, longitude: lng)
    return starts.filter { (appleId == nil || $0.appleId == nil) && MapPlace.key($0.name) == key && here.distance(from: CLLocation(latitude: $0.lat, longitude: $0.lng)) <= 250 }
      .min { here.distance(from: CLLocation(latitude: $0.lat, longitude: $0.lng)) < here.distance(from: CLLocation(latitude: $1.lat, longitude: $1.lng)) }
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
    query("datePlanData:listDateKinds", with: ["city": city], as: [String].self)
  }
}
