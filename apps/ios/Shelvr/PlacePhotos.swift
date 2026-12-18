import MapKit
import ShelvrKit
import SwiftUI

@MainActor final class PlacePhotos {
  enum Source {
    case url(URL)
    case cover(URL, pixels: Int)
    case lookAround(MapPlace, size: CGFloat = 104)
    case venue(MapPlace, size: CGFloat)
    case spot(CLLocationCoordinate2D)

    static func thumbnail(for place: MapPlace) -> Self {
      place.photo.map(Self.url) ?? .lookAround(place)
    }

    var id: String {
      switch self {
      case .url(let url): "url " + url.absoluteString
      case .cover(let url, let pixels): "url \(pixels) " + url.absoluteString
      case .lookAround(let place, let size): "look \(Int(size)) " + place.id
      case .venue(let place, let size): "venue \(Int(size)) " + place.id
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
  private static let snapshots = CallbackLimit(width: 2, abandonLimit: 2)

  func cached(_ source: Source) -> UIImage? { images.object(forKey: source.id as NSString) }

  func mayRetry(_ source: Source) -> Bool { cached(source) == nil && !missing.contains(source.id) }

  func photo(for source: Source) async -> UIImage? {
    let id = source.id
    if let image = cached(source) { return image }
    if missing.contains(id) { return nil }
    if let task = pending[id] { return try? await task.value }
    let task = Task {
      switch source {
      case .url(let url): try await Self.thumbnail(url)
      case .cover(let url, let pixels): try await Self.thumbnail(url, pixels: pixels)
      case .lookAround(let place, let size):
        try await Self.lookAround(appleId: place.appleId, at: .init(latitude: place.lat, longitude: place.lng), size: size)
      case .venue(let place, let size):
        try await Self.lookAround(appleId: place.appleId, at: nil, size: size)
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

  @concurrent private static func thumbnail(_ url: URL, pixels: Int = 120) async throws -> UIImage? {
    switch await SavedThumbnail.fetch(url, pixels: pixels, session: .shared) {
    case .image(let data): return UIImage(data: data)
    case .retry: throw URLError(.networkConnectionLost)
    case .unavailable: return nil
    }
  }

  private static func lookAround(appleId: String?, at point: CLLocationCoordinate2D?, size: CGFloat) async throws -> UIImage? {
    guard !snapshots.isClosed else { throw CallbackLimitClosed() }
    var scene: MKLookAroundScene?
    if let raw = appleId, let identifier = MKMapItem.Identifier(rawValue: raw) {
      do {
        let item = try await MKMapItemRequest(mapItemIdentifier: identifier).mapItem
        scene = try await MKLookAroundSceneRequest(mapItem: item).scene
      } catch let error as MKError where error.code == .placemarkNotFound {
      } catch where point != nil {
      }
    }
    if scene == nil, let point {
      scene = try await MKLookAroundSceneRequest(coordinate: point).scene
    }
    guard let scene else { return nil }
    let options = MKLookAroundSnapshotter.Options()
    options.size = CGSize(width: size, height: size)
    options.pointOfInterestFilter = .excludingAll
    return try await snapshot(MKLookAroundSnapshotter(scene: scene, options: options))
  }

  private static func snapshot(_ snapshotter: MKLookAroundSnapshotter) async throws -> UIImage {
    try await snapshots.run(timeout: .seconds(10)) { finish in
      snapshotter.getSnapshotWithCompletionHandler { snapshot, error in
        withExtendedLifetime(snapshotter) {}
        finish(snapshot.map { .success($0.image) } ?? .failure(error ?? MKError(.unknown)))
      }
    }
  }
}

struct PlacePhoto<Placeholder: View>: View {
  let source: PlacePhotos.Source
  @ViewBuilder let placeholder: () -> Placeholder
  @State private var image: UIImage?

  var body: some View {
    Group {
      if let image = image ?? PlacePhotos.shared.cached(source) {
        Image(uiImage: image).resizable().scaledToFill()
      } else {
        placeholder()
      }
    }
    .task(id: source.id) {
      image = PlacePhotos.shared.cached(source)
      let loaded = await PlacePhotos.shared.photo(for: source)
      if !Task.isCancelled { image = loaded }
    }
  }
}
