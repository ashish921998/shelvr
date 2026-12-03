import ImageIO
import MapKit
import ShelvrKit
import UIKit

@MainActor final class PlacePhotos {
  enum Source {
    case url(URL)
    case lookAround(MapPlace)

    var id: String {
      switch self {
      case .url(let url): "url " + url.absoluteString
      case .lookAround(let place): "look " + place.id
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
      case .lookAround(let place): try await Self.lookAround(place)
      }
    }
    pending[id] = task
    let result = await task.result
    pending[id] = nil
    guard case .success(let image) = result else { return nil }
    if let image { images.setObject(image, forKey: id as NSString) } else { missing.insert(id) }
    return image
  }

  private nonisolated static func thumbnail(_ url: URL) async throws -> UIImage? {
    let (data, response) = try await URLSession.shared.data(from: url)
    guard let response = response as? HTTPURLResponse, (200..<300).contains(response.statusCode),
      let source = CGImageSourceCreateWithData(data as CFData, nil) else { throw URLError(.badServerResponse) }
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceThumbnailMaxPixelSize: 120
    ]
    guard let thumbnail = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
      throw URLError(.cannotDecodeContentData)
    }
    return UIImage(cgImage: thumbnail)
  }

  private nonisolated static func lookAround(_ place: MapPlace) async throws -> UIImage? {
    var scene: MKLookAroundScene?
    if let raw = place.appleId, let identifier = MKMapItem.Identifier(rawValue: raw),
      let item = try? await MKMapItemRequest(mapItemIdentifier: identifier).mapItem {
      scene = try? await MKLookAroundSceneRequest(mapItem: item).scene
    }
    if scene == nil {
      scene = try await MKLookAroundSceneRequest(coordinate: .init(latitude: place.lat, longitude: place.lng)).scene
    }
    guard let scene else { return nil }
    let options = MKLookAroundSnapshotter.Options()
    options.size = CGSize(width: 104, height: 104)
    options.pointOfInterestFilter = .excludingAll
    return try await MKLookAroundSnapshotter(scene: scene, options: options).snapshot.image
  }
}
