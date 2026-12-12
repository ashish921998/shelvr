import MapKit
import ShelvrKit
import UIKit

@MainActor final class PlacePhotos {
  enum Source {
    case url(URL)
    case lookAround(MapPlace, size: CGFloat = 104)
    case spot(CLLocationCoordinate2D)
    case planStop(city: String, name: String)

    var id: String {
      switch self {
      case .url(let url): "url " + url.absoluteString
      case .lookAround(let place, let size): "look \(Int(size)) " + place.id
      case .planStop(let city, let name): "plan \(city) \(name)"
      case .spot(let point): "spot \(point.latitude),\(point.longitude)"
      }
    }
  }

  static let shared = PlacePhotos()
  private let images: NSCache<NSString, UIImage> = {
    let cache = NSCache<NSString, UIImage>()
    cache.countLimit = 150
    return cache
  }()
  private var missing = Set<String>()
  private var pending: [String: Task<UIImage?, any Error>] = [:]

  func cached(_ source: Source) -> UIImage? { images.object(forKey: source.id as NSString) }

  func photo(for source: Source) async -> UIImage? {
    let id = source.id
    if let image = cached(source) { return image }
    if missing.contains(id) { return nil }
    if let task = pending[id] { return try? await task.value }
    let task = Task {
      switch source {
      case .url(let url): try await Self.thumbnail(url)
      case .lookAround(let place, let size):
        try await Self.lookAround(appleId: place.appleId, at: .init(latitude: place.lat, longitude: place.lng), size: size)
      case .planStop(let city, let name): try await Self.planStop(city: city, name: name)
      case .spot(let point): try await Self.lookAround(appleId: nil, at: point, size: 104)
      }
    }
    pending[id] = task
    let result = await task.result
    pending[id] = nil
    guard case .success(let image) = result else { return nil }
    if let image { images.setObject(image, forKey: id as NSString) } else { missing.insert(id) }
    return image
  }

  @concurrent private static func thumbnail(_ url: URL) async throws -> UIImage? {
    switch await SavedThumbnail.fetch(url, pixels: 120, session: .shared) {
    case .image(let data): return UIImage(data: data)
    case .retry: throw URLError(.networkConnectionLost)
    case .unavailable: return nil
    }
  }

  private static func planStop(city: String, name: String) async throws -> UIImage? {
    guard let anchor = SampleReel.all.first(where: { $0.id == city })?.places.first else { return nil }
    let center = CLLocation(latitude: anchor.lat, longitude: anchor.lng)
    let request = MKLocalSearch.Request()
    request.naturalLanguageQuery = name + ", " + city.replacingOccurrences(of: "-", with: " ")
    request.resultTypes = .pointOfInterest
    request.region = MKCoordinateRegion(center: center.coordinate, latitudinalMeters: 80_000, longitudinalMeters: 80_000)
    let results = try await MKLocalSearch(request: request).start().mapItems
    let matches = results.filter { item in
      guard let location = item.placemark.location, let candidate = item.name else { return false }
      return FirstPlan.matchesPhoto(name: name, candidate: candidate, distanceInMeters: center.distance(from: location))
    }
    guard matches.count == 1, let item = matches.first,
      let scene = try await MKLookAroundSceneRequest(mapItem: item).scene else { return nil }
    return try await snapshot(scene, size: 104)
  }

  private nonisolated static func lookAround(appleId: String?, at point: CLLocationCoordinate2D, size: CGFloat) async throws -> UIImage? {
    var scene: MKLookAroundScene?
    if let raw = appleId, let identifier = MKMapItem.Identifier(rawValue: raw),
      let item = try? await MKMapItemRequest(mapItemIdentifier: identifier).mapItem {
      scene = try? await MKLookAroundSceneRequest(mapItem: item).scene
    }
    if scene == nil {
      scene = try await MKLookAroundSceneRequest(coordinate: point).scene
    }
    guard let scene else { return nil }
    return try await snapshot(scene, size: size)
  }

  private nonisolated static func snapshot(_ scene: MKLookAroundScene, size: CGFloat) async throws -> UIImage {
    let options = MKLookAroundSnapshotter.Options()
    options.size = CGSize(width: size, height: size)
    options.pointOfInterestFilter = .excludingAll
    return try await MKLookAroundSnapshotter(scene: scene, options: options).snapshot.image
  }
}
