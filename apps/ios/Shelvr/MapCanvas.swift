import MapKit
import ShelvrKit
import SwiftUI

struct MapCanvas: UIViewControllerRepresentable {
  let places: [MapPlace]
  let cameraCommand: MapCameraCommand?
  let filters: MapFilters
  let opening: [MapPlace]?
  let visited: Set<String>
  let selectedLabelID: String?
  let copy: Copy
  let topControlsHeight: CGFloat
  let bottomControlsHeight: CGFloat
  let locateFrame: CGRect?
  let onArea: (DiscoverBox, MapViewport) -> Void
  let onUserMove: () -> Void
  let onPick: (MapPlace) -> Void
  let onCluster: ([MapPlace]) -> Void
  let onEmptyTap: () -> Void
  var photoPins = false

  func makeCoordinator() -> Coordinator { Coordinator(self) }

  func makeUIViewController(context: Context) -> Container {
    let controller = Container()
    let map = controller.map
    map.delegate = context.coordinator
    map.register(PlaceAnnotationView.self, forAnnotationViewWithReuseIdentifier: PlaceAnnotationView.placeIdentifier)
    map.register(PlaceAnnotationView.self, forAnnotationViewWithReuseIdentifier: MKMapViewDefaultClusterAnnotationViewReuseIdentifier)
    map.pointOfInterestFilter = .excludingAll
    context.coordinator.installNames(on: map)
    controller.coordinator = context.coordinator
    return controller
  }

  func updateUIViewController(_ controller: Container, context: Context) {
    if controller.additionalSafeAreaInsets.bottom != bottomControlsHeight {
      controller.additionalSafeAreaInsets.bottom = bottomControlsHeight
    }
    context.coordinator.update(self, map: controller.map)
  }

  final class Container: UIViewController {
    let map = MKMapView()
    weak var coordinator: Coordinator?

    override func loadView() { view = map }

    override func viewSafeAreaInsetsDidChange() {
      super.viewSafeAreaInsetsDidChange()
      coordinator?.refitIfCovered(on: map)
    }
  }

  final class Pin: NSObject, MKAnnotation {
    let place: MapPlace
    let visited: Bool
    let coordinate: CLLocationCoordinate2D
    var title: String? { place.name }
    init(_ place: MapPlace, visited: Bool) {
      self.place = place
      self.visited = visited
      self.coordinate = place.coordinate
    }
  }

  final class Coordinator: NSObject, MKMapViewDelegate, UIGestureRecognizerDelegate {
    var parent: MapCanvas
    var pins: [String: Pin] = [:]
    var opened = false
    var queryingNearby = false
    private var framing: (rect: MKMapRect, padding: UIEdgeInsets, width: Double?)?
    private var compactPins = true
    private var pinDensity = MapPinDensity(mapPointsPerScreenPoint: MKMapRect.world.width / 390)
    private var nameLayout: Task<Void, Never>?
    private let addedViews = NSHashTable<PlaceAnnotationView>.weakObjects()
    private var pickAnimations: Set<String> = []
    private var retiring: [String: Pin] = [:]
    private let nameOverlay = UIView()
    init(_ parent: MapCanvas) { self.parent = parent }

    func installNames(on map: MKMapView) {
      nameOverlay.frame = map.bounds
      nameOverlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      nameOverlay.isUserInteractionEnabled = false
      nameOverlay.accessibilityElementsHidden = true
      map.addSubview(nameOverlay)
      let tap = UITapGestureRecognizer(target: self, action: #selector(tappedMap(_:)))
      tap.cancelsTouchesInView = false
      tap.delegate = self
      map.addGestureRecognizer(tap)
    }

    @objc private func tappedMap(_ tap: UITapGestureRecognizer) {
      guard let map = tap.view as? MKMapView, parent.selectedLabelID != nil else { return }
      var hit = map.hitTest(tap.location(in: map), with: nil)
      while let view = hit {
        if view is MKAnnotationView { return }
        hit = view.superview
      }
      parent.onEmptyTap()
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
      shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
      shouldRequireFailureOf other: UIGestureRecognizer) -> Bool {
      (other as? UITapGestureRecognizer)?.numberOfTapsRequired == 2
    }

    func update(_ parent: MapCanvas, map: MKMapView) {
      let previousPick = self.parent.selectedLabelID
      let selectionChanged = previousPick != parent.selectedLabelID
      self.parent = parent
      let repicked = selectionChanged ? Set([previousPick, parent.selectedLabelID].compactMap { $0 }) : []
      if selectionChanged { pickAnimations = repicked }
      synchronizePins(on: map, repicked: repicked)
      applyPendingCamera(on: map)
      if selectionChanged { clearNames(); nameLayout?.cancel(); nameLayout = nil }
      scheduleNames(on: map)
    }

    private func applyPendingCamera(on map: MKMapView) {
      guard !map.bounds.isEmpty else { return }
      if let action = parent.cameraCommand?.consume() { apply(action, on: map) }
      if !opened, let places = parent.opening {
        opened = true
        fit(places, on: map, animated: false)
      }
    }

    private func apply(_ action: MapCameraCommand.Action, on map: MKMapView) {
      switch action {
      case let .locate(coordinate):
        opened = true
        queryingNearby = true
        map.showsUserLocation = true
        let side = 6000 * MKMapPointsPerMeterAtLatitude(coordinate.latitude)
        let point = MKMapPoint(coordinate)
        show(MKMapRect(x: point.x - side / 2, y: point.y - side / 2, width: side, height: side), on: map, animated: true)
      case let .overview(places):
        opened = true
        queryingNearby = false
        fit(places, on: map, animated: true)
      case .fitFilteredPlaces:
        let padding = edgePadding(on: map)
        let uncovered = map.bounds.inset(by: .init(top: padding.top, left: 0, bottom: padding.bottom, right: 0))
        guard opened, !parent.places.isEmpty,
          !parent.places.contains(where: { uncovered.contains(map.convert($0.coordinate, toPointTo: map)) })
        else { return }
        fit(parent.places, on: map, animated: true)
      }
    }

    private var usesOverviewDensity: Bool {
      let filters = parent.filters
      return compactPins && !filters.hasSearch && filters.kinds.isEmpty && filters.went == .all
    }

    private func synchronizePins(on map: MKMapView, rebuild: Bool = false, repicked: Set<String> = []) {
      var places: [MapPlace]
      if usesOverviewDensity {
        places = pinDensity.representatives(from: parent.places) { place in
          map.bounds.contains(map.convert(place.coordinate, toPointTo: map))
        }
        if let selected = parent.places.first(where: { $0.id == parent.selectedLabelID }),
          !places.contains(where: { $0.id == selected.id }) { places.append(selected) }
      } else { places = parent.places }
      let ids = Set(places.map(\.id))
      let removed = pins.keys.filter { !ids.contains($0) }
      map.removeAnnotations(removed.compactMap { pins.removeValue(forKey: $0) })
      let stale = rebuild ? Array(retiring.keys) : retiring.keys.filter { !ids.contains($0) }
      map.removeAnnotations(stale.compactMap { retiring.removeValue(forKey: $0) })
      var added: [Pin] = []
      for place in places {
        let went = parent.visited.contains(place.id)
        if let current = pins[place.id] {
          if !rebuild, !repicked.contains(place.id), current.place == place && current.visited == went { continue }
          if !rebuild, repicked.contains(place.id) { retire(current, on: map) } else { map.removeAnnotation(current) }
        }
        let pin = Pin(place, visited: went)
        pins[place.id] = pin
        added.append(pin)
      }
      pickAnimations.formIntersection(ids)
      map.addAnnotations(added)
    }

    private func retire(_ pin: Pin, on map: MKMapView) {
      if let earlier = retiring.updateValue(pin, forKey: pin.place.id) { map.removeAnnotation(earlier) }
      Task { [weak self, weak map] in
        try? await Task.sleep(for: .milliseconds(500))
        guard let self, let map, self.retiring[pin.place.id] === pin else { return }
        self.retiring[pin.place.id] = nil
        map.removeAnnotation(pin)
        self.relayoutNames(on: map)
      }
    }

    private func fit(_ places: [MapPlace], on map: MKMapView, animated: Bool) {
      guard let first = places.first else { return }
      var rect = MKMapRect.null
      let origin = MKMapPoint(first.coordinate)
      for place in places {
        var point = MKMapPoint(place.coordinate)
        point.x -= ((point.x - origin.x) / MKMapRect.world.width).rounded() * MKMapRect.world.width
        rect = rect.union(MKMapRect(x: point.x, y: point.y, width: 1, height: 1))
      }
      let pad = 700 * MKMapPointsPerMeterAtLatitude(first.lat)
      show(rect.insetBy(dx: -pad, dy: -pad), on: map, animated: animated)
    }

    private func edgePadding(on map: MKMapView) -> UIEdgeInsets {
      let maxInset = map.bounds.height * 0.35
      return .init(top: min(maxInset, map.safeAreaInsets.top + parent.topControlsHeight + 8), left: 32,
        bottom: min(maxInset, map.safeAreaInsets.bottom + 8), right: 32)
    }

    private func show(_ rect: MKMapRect, on map: MKMapView, animated: Bool) {
      let padding = edgePadding(on: map)
      framing = (rect, padding, nil)
      map.setVisibleMapRect(rect, edgePadding: padding, animated: animated && !UIAccessibility.isReduceMotionEnabled)
    }

    func refitIfCovered(on map: MKMapView) {
      guard let framing, edgePadding(on: map).bottom > framing.padding.bottom + 1, let width = framing.width
      else { return }
      guard abs(map.visibleMapRect.width - width) <= width * 0.1 else {
        self.framing = nil
        return
      }
      show(framing.rect, on: map, animated: true)
    }

    func mapView(_ map: MKMapView, regionWillChangeAnimated animated: Bool) {
      clearNames()
      nameLayout?.cancel()
      nameLayout = nil
      if hasActiveGesture(map) {
        framing = nil
        opened = true
        queryingNearby = false
        parent.onUserMove()
      }
    }

    private func hasActiveGesture(_ view: UIView) -> Bool {
      for gesture in view.gestureRecognizers ?? [] {
        if gesture.state == .began || gesture.state == .changed { return true }
      }
      return view.subviews.contains(where: hasActiveGesture)
    }

    func mapView(_ map: MKMapView, regionDidChangeAnimated animated: Bool) {
      if framing?.width == nil { framing?.width = map.visibleMapRect.width }
      let region = map.region
      updatePinScale(on: map)
      scheduleNames(on: map)
      if let box = DiscoverBox.visible(latitude: region.center.latitude, longitude: region.center.longitude,
        latitudeDelta: region.span.latitudeDelta, longitudeDelta: region.span.longitudeDelta,
        width: map.bounds.width, height: map.bounds.height, tilted: map.camera.pitch > 0) {
        let result = queryingNearby
          ? box.includingNearby(latitude: region.center.latitude, longitude: region.center.longitude)
          : box
        let viewport = MapViewport(center: region.center,
          cityScale: region.span.longitudeDelta <= map.bounds.width * 360 / (256 * 512))
        Task { @MainActor in parent.onArea(result, viewport) }
      }
    }

    func mapViewDidChangeVisibleRegion(_ map: MKMapView) { relayoutNames(on: map) }

    private func relayoutNames(on map: MKMapView) {
      clearNames()
      nameLayout?.cancel()
      nameLayout = nil
      scheduleNames(on: map)
    }

    func mapView(_ map: MKMapView, didAdd views: [MKAnnotationView]) {
      for case let view as PlaceAnnotationView in views { addedViews.add(view) }
      let shown = views.flatMap { view -> [MKAnnotation] in
        (view.annotation as? MKClusterAnnotation)?.memberAnnotations ?? view.annotation.map { [$0] } ?? []
      }
      let replaced = shown.compactMap { annotation -> Pin? in
        guard let pin = annotation as? Pin, pins[pin.place.id] === pin else { return nil }
        return retiring.removeValue(forKey: pin.place.id)
      }
      map.removeAnnotations(replaced)
      scheduleNames(on: map)
    }

    func mapViewDidFinishRenderingMap(_ map: MKMapView, fullyRendered: Bool) {
      applyPendingCamera(on: map)
      scheduleNames(on: map)
    }

    private func scheduleNames(on map: MKMapView) {
      guard !compactPins || parent.selectedLabelID != nil, nameLayout == nil else { return }
      nameLayout = Task { @MainActor [weak self, weak map] in
        do { try await Task.sleep(for: .milliseconds(100)) } catch { return }
        guard !Task.isCancelled, let self else { return }
        nameLayout = nil
        guard let map, !compactPins || parent.selectedLabelID != nil else { return }
        layoutNames(on: map)
      }
    }

    private func clearNames() {
      for label in nameOverlay.subviews { label.removeFromSuperview() }
    }

    private func layoutNames(on map: MKMapView) {
      clearNames()
      let attributionClearance: CGFloat = 24
      let usable = map.bounds.inset(by: UIEdgeInsets(top: map.safeAreaInsets.top + parent.topControlsHeight + 8,
        left: 8, bottom: map.safeAreaInsets.bottom + attributionClearance, right: 8))
      let visible = addedViews.allObjects.filter { view in
        guard let annotation = view.annotation else { return false }
        return map.view(for: annotation) === view && !view.isHidden &&
          map.bounds.intersects(view.convert(view.bounds, to: map))
      }
      let targets = visible.map { (view: $0, frame: $0.convert($0.pinHitBounds, to: map)) }
      var occupied: [CGRect] = []
      if let locateFrame = parent.locateFrame, let window = map.window {
        occupied.append(map.convert(locateFrame, from: window).insetBy(dx: -4, dy: -4))
      }
      if let location = map.view(for: map.userLocation) {
        occupied.append(location.convert(location.bounds, to: map).insetBy(dx: -2, dy: -2))
      }
      let candidates = visible.compactMap { view
        -> (view: PlaceAnnotationView, pin: Pin, priority: MapPlace.LabelPriority, distance: CGFloat)? in
        guard !view.showsPhoto, let pin = view.annotation as? Pin,
          !compactPins || pin.place.id == parent.selectedLabelID,
          let priority = pin.place.labelPriority(selectedID: parent.selectedLabelID, query: parent.filters.search)
        else { return nil }
        let center = view.convert(CGPoint(x: view.bounds.midX, y: view.bounds.midY), to: map)
        guard usable.contains(center) else { return nil }
        let distance = hypot(center.x - usable.midX, center.y - usable.midY)
        return (view, pin, priority, distance)
      }.sorted {
        if $0.priority != $1.priority { return $0.priority.rawValue < $1.priority.rawValue }
        if $0.distance != $1.distance { return $0.distance < $1.distance }
        return $0.pin.place.id < $1.pin.place.id
      }
      map.bringSubviewToFront(nameOverlay)
      for candidate in candidates {
        guard nameOverlay.subviews.count < 3 else { break }
        let view = candidate.view
        let marker = view.convert(view.bounds, to: map)
        let badge = MapPlaceNameBadge(title: candidate.pin.place.name, traits: map.traitCollection)
        let size = badge.bounds.size
        let y = marker.midY - size.height / 2
        var positions = [CGPoint(x: marker.maxX + 3, y: y), CGPoint(x: marker.minX - size.width - 3, y: y)]
        if candidate.priority != .saved {
          let x = marker.midX - size.width / 2
          positions.append(CGPoint(x: x, y: marker.minY - size.height - 3))
          positions.append(CGPoint(x: x, y: marker.maxY + 3))
        }
        for position in positions {
          let frame = CGRect(origin: position, size: size)
          guard usable.contains(frame),
            !targets.contains(where: { $0.view !== view && $0.frame.intersects(frame) }),
            !occupied.contains(where: { $0.intersects(frame) }) else { continue }
          badge.frame = frame
          nameOverlay.addSubview(badge)
          occupied.append(frame.insetBy(dx: -3, dy: -3))
          break
        }
      }
    }

    private func updatePinScale(on map: MKMapView) {
      let halfSample = min(24, map.bounds.width / 4)
      guard halfSample > 0, map.bounds.height > 0 else { return }
      let left = CGPoint(x: map.bounds.midX - halfSample, y: map.bounds.midY)
      let right = CGPoint(x: map.bounds.midX + halfSample, y: map.bounds.midY)
      let west = map.convert(left, toCoordinateFrom: map)
      let east = map.convert(right, toCoordinateFrom: map)
      guard CLLocationCoordinate2DIsValid(west), CLLocationCoordinate2DIsValid(east) else { return }
      let start = CLLocation(latitude: west.latitude, longitude: west.longitude)
      let end = CLLocation(latitude: east.latitude, longitude: east.longitude)
      let metersPerPoint = start.distance(from: end) / (2 * halfSample)
      let nextCompact = !parent.photoPins && (compactPins ? metersPerPoint > 8 : metersPerPoint >= 10)
      let changedStyle = nextCompact != compactPins
      compactPins = nextCompact
      if nextCompact {
        pinDensity = MapPinDensity(projectedStart: MKMapPoint(west), projectedEnd: MKMapPoint(east),
          screenDistance: 2 * halfSample)
      }
      guard changedStyle || usesOverviewDensity else { return }
      clearNames()
      synchronizePins(on: map, rebuild: changedStyle)
    }

    func mapView(_ map: MKMapView, viewFor annotation: any MKAnnotation) -> MKAnnotationView? {
      let identifier: String
      switch annotation {
      case is Pin: identifier = PlaceAnnotationView.placeIdentifier
      case is MKClusterAnnotation: identifier = MKMapViewDefaultClusterAnnotationViewReuseIdentifier
      default: return nil
      }
      let view = map.dequeueReusableAnnotationView(withIdentifier: identifier, for: annotation) as? PlaceAnnotationView
      if let view {
        addedViews.add(view)
        view.photoSizeChanged = { [weak self, weak map] in
          if let map { self?.scheduleNames(on: map) }
        }
        let id = (annotation as? Pin)?.place.id
        let picked = id != nil && id == parent.selectedLabelID
        view.configure(copy: parent.copy, compact: compactPins, picked: picked)
        let animated = id.map { pickAnimations.remove($0) != nil } ?? false
        if animated { view.setPicked(!picked, animated: false) }
        view.setPicked(picked, animated: animated)
      }
      return view
    }

    func mapView(_ map: MKMapView, didSelect view: MKAnnotationView) {
      guard let annotation = view.annotation else { return }
      map.deselectAnnotation(annotation, animated: false)
      if let pin = annotation as? Pin { parent.onPick(pin.place) }
      if let cluster = annotation as? MKClusterAnnotation {
        parent.onUserMove()
        let places = cluster.memberAnnotations.compactMap { ($0 as? Pin)?.place }
        if map.region.span.longitudeDelta < 0.01 ||
          Set(places.map { MKMapPoint($0.coordinate).x }).count == 1 {
          parent.onCluster(places)
        } else { fit(places, on: map, animated: true) }
      }
    }
  }
}

struct MapViewport: Equatable {
  let center: CLLocationCoordinate2D
  let cityScale: Bool

  static func == (lhs: Self, rhs: Self) -> Bool {
    lhs.center.latitude == rhs.center.latitude && lhs.center.longitude == rhs.center.longitude &&
      lhs.cityScale == rhs.cityScale
  }

  func city(among places: [MapPlace]) -> String? {
    guard cityScale else { return nil }
    let point = MKMapPoint(center)
    var nearest: String?
    var closest: CLLocationDistance = 50_000
    for place in places {
      guard let city = place.city, !city.isEmpty else { continue }
      let distance = point.distance(to: MKMapPoint(place.coordinate))
      if distance <= closest {
        closest = distance
        nearest = city
      }
    }
    return nearest
  }
}
