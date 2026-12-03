import MapKit
import ShelvrKit
import UIKit

@MainActor final class PlacePhotos {
  static let shared = PlacePhotos()
  private let images = NSCache<NSString, UIImage>()
  private var missing = Set<String>()
  private var pending: [String: Task<UIImage?, Never>] = [:]

  func cached(_ place: MapPlace) -> UIImage? { images.object(forKey: place.id as NSString) }

  func photo(for place: MapPlace) async -> UIImage? {
    if let image = cached(place) { return image }
    if missing.contains(place.id) { return nil }
    if let task = pending[place.id] { return await task.value }
    let task = Task { await Self.lookAround(place) }
    pending[place.id] = task
    let image = await task.value
    pending[place.id] = nil
    if let image { images.setObject(image, forKey: place.id as NSString) } else { missing.insert(place.id) }
    return image
  }

  private nonisolated static func lookAround(_ place: MapPlace) async -> UIImage? {
    var scene: MKLookAroundScene?
    if let raw = place.appleId, let identifier = MKMapItem.Identifier(rawValue: raw),
      let item = try? await MKMapItemRequest(mapItemIdentifier: identifier).mapItem {
      scene = try? await MKLookAroundSceneRequest(mapItem: item).scene
    }
    if scene == nil {
      scene = try? await MKLookAroundSceneRequest(coordinate: .init(latitude: place.lat, longitude: place.lng)).scene
    }
    guard let scene else { return nil }
    let options = MKLookAroundSnapshotter.Options()
    options.size = CGSize(width: 240, height: 240)
    options.pointOfInterestFilter = .excludingAll
    return try? await MKLookAroundSnapshotter(scene: scene, options: options).snapshot.image
  }
}
