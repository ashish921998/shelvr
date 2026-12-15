import MapKit

public enum MapClusterTap {
  public enum Response { case list, zoom(MKMapRect) }

  #if canImport(UIKit)
  public typealias Insets = UIEdgeInsets
  #else
  public typealias Insets = NSEdgeInsets
  #endif

  public static let paddingMeters = 700.0

  public static func fitRect(for places: [MapPlace]) -> MKMapRect? {
    guard let first = places.first else { return nil }
    let world = MKMapRect.world.width
    let origin = MKMapPoint(CLLocationCoordinate2D(latitude: first.lat, longitude: first.lng))
    var rect = MKMapRect.null
    for place in places {
      var point = MKMapPoint(CLLocationCoordinate2D(latitude: place.lat, longitude: place.lng))
      point.x -= ((point.x - origin.x) / world).rounded() * world
      rect = rect.union(MKMapRect(x: point.x, y: point.y, width: 1, height: 1))
    }
    let pad = paddingMeters * MKMapPointsPerMeterAtLatitude(first.lat)
    return rect.insetBy(dx: -pad, dy: -pad)
  }

  @MainActor
  public static func response(to members: [MapPlace], on map: MKMapView, edgePadding: Insets) -> Response? {
    guard let rect = fitRect(for: members) else { return nil }
    let visibleWidth = viewWidth(of: map)
    let coincident = Set(members.map { MKMapPoint(CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lng)).x })
      .count <= 1
    let longitudeSpan = visibleWidth / MKMapRect.world.width * 360
    let barelyZooms = map.mapRectThatFits(rect, edgePadding: edgePadding).width > visibleWidth * 0.75
    return coincident || longitudeSpan < 0.01 || barelyZooms ? .list : .zoom(rect)
  }

  @MainActor
  private static func viewWidth(of map: MKMapView) -> Double {
    let quarter = map.bounds.width / 4
    let center = map.convert(CGPoint(x: map.bounds.midX, y: map.bounds.midY), toCoordinateFrom: map)
    let aside = map.convert(CGPoint(x: map.bounds.midX + quarter, y: map.bounds.midY), toCoordinateFrom: map)
    guard CLLocationCoordinate2DIsValid(center), CLLocationCoordinate2DIsValid(aside), quarter > 0
    else { return map.visibleMapRect.width }
    return 4 * distance(from: MKMapPoint(center), to: MKMapPoint(aside))
  }

  static func distance(from: MKMapPoint, to: MKMapPoint) -> Double {
    let world = MKMapRect.world.width
    let dx = to.x - from.x
    return hypot(dx - (dx / world).rounded() * world, to.y - from.y)
  }
}
