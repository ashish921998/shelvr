import MapKit
import ShelvrKit
import SwiftUI

@MainActor final class PlacePhotos {
  enum Source {
    case cover(URL, pixels: Int)
    case lookAround(MapPlace, size: CGFloat = 104)
    case venue(MapPlace, size: CGFloat)
    case spot(CLLocationCoordinate2D)

    static func thumbnail(for place: MapPlace) -> Self {
      place.photo.map { .cover($0, pixels: 120) } ?? .lookAround(place)
    }

    var id: String {
      switch self {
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
    cache.totalCostLimit = 64 << 20
    return cache
  }()
  private var missing: [String: ContinuousClock.Instant] = [:]
  private var pending: [String: Task<UIImage?, any Error>] = [:]
  private static let snapshots = CallbackLimit(width: 2)

  func cached(_ source: Source) -> UIImage? { images.object(forKey: source.id as NSString) }

  func photo(for source: Source) async -> UIImage? {
    let id = source.id
    if let image = cached(source) { return image }
    if let since = missing[id], since.duration(to: .now) < .seconds(600) { return nil }
    if let task = pending[id] { return try? await task.value }
    let task = Task {
      switch source {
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
    if let image {
      let cost = image.cgImage.map { $0.bytesPerRow * $0.height } ?? 0
      images.setObject(image, forKey: id as NSString, cost: cost)
    } else { missing[id] = .now }
    return image
  }

  func phase(for source: Source) async -> AsyncImagePhase {
    guard let image = await photo(for: source) else { return .failure(URLError(.cannotDecodeContentData)) }
    return .success(Image(uiImage: image))
  }

  @concurrent private static func thumbnail(_ url: URL, pixels: Int) async throws -> UIImage? {
    switch await SavedThumbnail.bitmap(url, pixels: pixels, session: .shared) {
    case .image(let bitmap): return UIImage(cgImage: bitmap)
    case .retry: throw URLError(.networkConnectionLost)
    case .unavailable: return nil
    }
  }

  private static func lookAround(appleId: String?, at point: CLLocationCoordinate2D?, size: CGFloat) async throws -> UIImage? {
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

struct RemoteImage<Content: View>: View {
  let source: PlacePhotos.Source?
  @ViewBuilder let content: (AsyncImagePhase) -> Content
  @State private var phase: AsyncImagePhase = .empty

  init(source: PlacePhotos.Source?, @ViewBuilder content: @escaping (AsyncImagePhase) -> Content) {
    self.source = source
    self.content = content
  }

  init(url: URL?, pixels: Int = 1600, @ViewBuilder content: @escaping (AsyncImagePhase) -> Content) {
    self.init(source: url.map { .cover($0, pixels: pixels) }, content: content)
  }

  var body: some View {
    let cached = source.flatMap { PlacePhotos.shared.cached($0) }
    content(cached.map { .success(Image(uiImage: $0)) } ?? phase)
      .task(id: source?.id) {
        phase = .empty
        guard let source else { return }
        let loaded = await PlacePhotos.shared.phase(for: source)
        if !Task.isCancelled { phase = loaded }
      }
  }
}

struct PlacePhoto<Placeholder: View>: View {
  let source: PlacePhotos.Source
  @ViewBuilder let placeholder: () -> Placeholder

  var body: some View {
    RemoteImage(source: source) { phase in
      if let image = phase.image { image.resizable().scaledToFill() } else { placeholder() }
    }
  }
}
