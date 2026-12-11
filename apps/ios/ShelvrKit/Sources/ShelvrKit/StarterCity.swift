import Foundation

public enum StarterCity {
  public struct Anchor: Sendable {
    public let id: String
    public let lat, lng: Double

    public init(id: String, lat: Double, lng: Double) {
      self.id = id
      self.lat = lat
      self.lng = lng
    }
  }

  public static let limit = 3

  public static func key(_ account: String) -> String { "swift.starterCity." + account }

  public static func nearest(latitude: Double, longitude: Double, among anchors: [Anchor], withinKm: Double = 150) -> String? {
    anchors
      .map { ($0.id, MapPlace.km(latitude, longitude, $0.lat, $0.lng)) }
      .filter { $0.1 <= withinKm }
      .min { $0.1 < $1.1 }?.0
  }

  public static func ordered(_ ids: [String], first: String?) -> [String] {
    guard let first, ids.contains(first) else { return ids }
    return [first] + ids.filter { $0 != first }
  }

  public static func shows(saveCount: Int) -> Bool { saveCount < limit }

  public static func isSaved(_ url: URL, among saved: [String?]) -> Bool {
    let target = linkKey(url.absoluteString)
    return saved.contains { $0.map(linkKey) == target }
  }

  static func linkKey(_ link: String) -> String {
    guard let parts = URLComponents(string: link), let host = parts.host?.lowercased() else { return link }
    let bare = host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    let path = parts.path.hasSuffix("/") ? String(parts.path.dropLast()) : parts.path
    return bare + path
  }
}
