import MapKit
import ShelvrKit
import SwiftUI

struct TripDayMap: View {
  let trip: CityTrip
  let focus: TripFocus
  let selected: String?
  @Binding var position: MapCameraPosition
  let select: (TripPin) -> Void
  @Environment(\.palette) private var palette
  @Environment(\.copy) private var copy

  var body: some View {
    Map(position: $position) {
      if let stay = trip.stayPoint, let name = trip.stay?.name {
        Annotation(name, coordinate: .init(latitude: stay.lat, longitude: stay.lng)) { stayPin(name) }
      }
      ForEach(trip.routes(for: focus)) { route in
        MapPolyline(coordinates: route.points.map { .init(latitude: $0.lat, longitude: $0.lng) })
          .stroke(palette.tripDay(route.day).opacity(0.85),
            style: StrokeStyle(lineWidth: 3, lineCap: .round, lineJoin: .round, dash: [1, 7]))
      }
      ForEach(trip.pins(for: focus)) { pin in
        Annotation(pin.stop.name, coordinate: .init(latitude: pin.stop.lat, longitude: pin.stop.lng)) { stopPin(pin) }
          .annotationTitles(.hidden)
      }
    }
    .mapStyle(palette.mapStyle)
    .mapControls { MapCompass() }
  }

  private func stopPin(_ pin: TripPin) -> some View {
    let chosen = pin.id == selected
    let size: CGFloat = focus == .all ? 22 : 28
    let day = pin.day == 0 ? copy("tripPlanner.unplanned") : copy("trip.dayTab", ["day": pin.day.formatted()])
    return Button { select(pin) } label: {
      Text(pin.number.formatted())
        .font(.system(size: size * 0.46, weight: .bold, design: .rounded))
        .foregroundStyle(palette.onTripDay)
        .frame(width: size, height: size)
        .background(palette.tripDay(pin.day), in: Circle())
        .overlay { Circle().strokeBorder(.white, lineWidth: 2) }
        .shadow(color: palette.shadow.opacity(0.25), radius: 3, y: 1)
        .scaleEffect(chosen ? 1.3 : 1)
        .animation(.snappy, value: chosen)
    }
    .buttonStyle(.plain)
    .accessibilityLabel("\(day), \(pin.number.formatted()). \(pin.stop.name)")
    .accessibilityAddTraits(chosen ? .isSelected : [])
  }

  private func stayPin(_ name: String) -> some View {
    Image(systemName: "bed.double.fill")
      .font(.system(size: 13, weight: .bold))
      .foregroundStyle(palette.onInk)
      .frame(width: 30, height: 30)
      .background(palette.ink, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
      .overlay { RoundedRectangle(cornerRadius: 9, style: .continuous).strokeBorder(.white, lineWidth: 2) }
      .shadow(color: palette.shadow.opacity(0.25), radius: 3, y: 1)
      .accessibilityLabel(copy("tripPlanner.stayingAt", ["name": name]))
  }
}

enum TripCamera {
  static func framing(_ points: [TripPoint]) -> MapCameraPosition {
    let lats = points.map(\.lat), lngs = points.map(\.lng)
    guard let south = lats.min(), let north = lats.max(), let west = lngs.min(), let east = lngs.max(), east - west <= 180 else {
      return .automatic
    }
    return .region(MKCoordinateRegion(center: .init(latitude: (south + north) / 2, longitude: (west + east) / 2),
      span: .init(latitudeDelta: max(0.02, (north - south) * 1.5), longitudeDelta: max(0.02, (east - west) * 1.5))))
  }

  static func stop(_ stop: CityTrip.Stop) -> MapCameraPosition {
    .region(MKCoordinateRegion(center: .init(latitude: stop.lat, longitude: stop.lng),
      latitudinalMeters: 700, longitudinalMeters: 700))
  }
}
