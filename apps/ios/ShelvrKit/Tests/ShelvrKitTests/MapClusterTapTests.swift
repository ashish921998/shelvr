import MapKit
import Testing
@testable import ShelvrKit

private func place(_ id: String, lat: Double, lng: Double) -> MapPlace {
  MapPlace(source: .saved(itemID: id), name: id, lat: lat, lng: lng, appleId: nil, city: nil,
    category: nil, cuisine: nil, kinds: [])
}

private let greenpoint = [
  place("The Snail", lat: 40.7178, lng: -73.9502),
  place("Bernie's", lat: 40.7182, lng: -73.9521),
  place("Chrissy's Pizza", lat: 40.7224, lng: -73.9485),
]

private let phonePadding = MapClusterTap.Insets(top: 170, left: 32, bottom: 122, right: 32)

@MainActor
private func phoneMap(framing rect: MKMapRect) -> MKMapView {
  let map = MKMapView(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
  map.setVisibleMapRect(rect, edgePadding: phonePadding, animated: false)
  return map
}

private func widened(_ rect: MKMapRect, by factor: Double) -> MKMapRect {
  rect.insetBy(dx: -rect.width * (factor - 1) / 2, dy: -rect.height * (factor - 1) / 2)
}

private extension MapClusterTap.Response {
  var opensList: Bool { if case .list = self { true } else { false } }
}

@MainActor @Test func aClusterSeenFromFarAwayZoomsFirstThenOpensItsListOnceFramed() throws {
  let members = try #require(MapClusterTap.fitRect(for: greenpoint))
  let map = phoneMap(framing: widened(members, by: 8))

  guard case .zoom(let target)? = MapClusterTap.response(to: greenpoint, on: map, edgePadding: phonePadding)
  else { Issue.record("expected the first tap to zoom"); return }
  #expect(MKMapRectEqualToRect(target, members))

  map.setVisibleMapRect(target, edgePadding: phonePadding, animated: false)
  #expect(map.region.span.longitudeDelta >= 0.01)
  #expect(abs(map.mapRectThatFits(members, edgePadding: phonePadding).width / map.visibleMapRect.width - 1) < 0.05)
  #expect(MapClusterTap.response(to: greenpoint, on: map, edgePadding: phonePadding)?.opensList == true)
}

@MainActor @Test func aFramedClusterOpensItsListOnARotatedMapToo() throws {
  let members = try #require(MapClusterTap.fitRect(for: greenpoint))
  let map = phoneMap(framing: members)
  let camera = map.camera.copy() as! MKMapCamera
  camera.heading = 54
  map.setCamera(camera, animated: false)

  #expect(abs(map.camera.heading - 54) < 1)
  #expect(MapClusterTap.response(to: greenpoint, on: map, edgePadding: phonePadding)?.opensList == true)
}

@MainActor @Test func aRotatedMapStillZoomsToAClusterSeenFromFarAway() throws {
  let members = try #require(MapClusterTap.fitRect(for: greenpoint))
  let map = phoneMap(framing: widened(members, by: 8))
  let camera = map.camera.copy() as! MKMapCamera
  camera.heading = 54
  map.setCamera(camera, animated: false)

  #expect(MapClusterTap.response(to: greenpoint, on: map, edgePadding: phonePadding)?.opensList == false)
}

@MainActor @Test func aClusterTappedOnTheWholeWorldZoomsIn() {
  let map = MKMapView(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
  map.setVisibleMapRect(MKMapRect.world, animated: false)

  #expect(map.visibleMapRect.width > MKMapRect.world.width / 5)
  #expect(MapClusterTap.response(to: greenpoint, on: map, edgePadding: phonePadding)?.opensList == false)
}

@Test func aQuarterOfTheWorldMeasuresTheSameEitherSideOfTheAntimeridian() {
  let world = MKMapRect.world.width
  let quarter = world / 4
  let middle = MKMapPoint(x: world / 2, y: world / 2)
  let nearSeam = MKMapPoint(x: world - quarter / 2, y: world / 2)
  let pastSeam = MKMapPoint(x: quarter / 2, y: world / 2)

  #expect(abs(MapClusterTap.distance(from: middle, to: MKMapPoint(x: middle.x + quarter, y: middle.y)) - quarter) < 1)
  #expect(abs(MapClusterTap.distance(from: middle, to: MKMapPoint(x: middle.x - quarter, y: middle.y)) - quarter) < 1)
  #expect(abs(MapClusterTap.distance(from: nearSeam, to: pastSeam) - quarter) < 1)
  #expect(abs(4 * MapClusterTap.distance(from: middle, to: MKMapPoint(x: middle.x + quarter, y: middle.y)) - world) < 1)
}

@MainActor @Test func aMapWithNoWidthKeepsMeasuringItsVisibleRect() throws {
  let members = try #require(MapClusterTap.fitRect(for: greenpoint))
  let map = MKMapView(frame: .zero)
  map.setVisibleMapRect(widened(members, by: 8), animated: false)

  #expect(MapClusterTap.response(to: greenpoint, on: map, edgePadding: phonePadding)?.opensList == false)
}

@MainActor @Test func theDecisionMeasuresTheFitWithTheMapsEdgePadding() throws {
  let members = try #require(MapClusterTap.fitRect(for: greenpoint))
  let map = phoneMap(framing: widened(members, by: 1.2))
  let unpadded = MapClusterTap.Insets(top: 0, left: 0, bottom: 0, right: 0)

  #expect(MapClusterTap.response(to: greenpoint, on: map, edgePadding: phonePadding)?.opensList == true)
  #expect(MapClusterTap.response(to: greenpoint, on: map, edgePadding: unpadded)?.opensList == false)
}

@MainActor @Test func aClusterAtStreetZoomOrAtOnePointOpensItsList() throws {
  let members = try #require(MapClusterTap.fitRect(for: greenpoint))
  let street = phoneMap(framing: widened(members, by: 0.25))
  let city = phoneMap(framing: widened(members, by: 20))
  let stacked = [place("Upstairs", lat: 40.72, lng: -73.95), place("Downstairs", lat: 40.72, lng: -73.95)]

  #expect(street.region.span.longitudeDelta < 0.01)
  #expect(MapClusterTap.response(to: greenpoint, on: street, edgePadding: phonePadding)?.opensList == true)
  #expect(MapClusterTap.response(to: stacked, on: city, edgePadding: phonePadding)?.opensList == true)
  #expect(MapClusterTap.response(to: [], on: city, edgePadding: phonePadding) == nil)
}

@MainActor @Test func placesOnOneLongitudeKilometresApartZoomRatherThanCountAsOnePoint() throws {
  let column = [place("North", lat: 40.80, lng: -73.95), place("South", lat: 40.72, lng: -73.95)]
  let members = try #require(MapClusterTap.fitRect(for: column))
  let map = phoneMap(framing: widened(members, by: 20))

  guard case .zoom(let target)? = MapClusterTap.response(to: column, on: map, edgePadding: phonePadding)
  else { Issue.record("expected places 9 km apart on one longitude to zoom"); return }
  #expect(MKMapRectEqualToRect(target, members))
}

@Test func framingAClusterKeepsSevenHundredMetresAroundItsMembers() throws {
  let rect = try #require(MapClusterTap.fitRect(for: [place("Only", lat: 40.72, lng: -73.95)]))
  let pad = MapClusterTap.paddingMeters * MKMapPointsPerMeterAtLatitude(40.72)

  #expect(abs(rect.width - (1 + 2 * pad)) < 1)
  #expect(MapClusterTap.fitRect(for: []) == nil)
}
