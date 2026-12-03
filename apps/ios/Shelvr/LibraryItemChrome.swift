import MapKit
import ShelvrKit
import SwiftUI

struct ItemRoundButton: View {
  let symbol: String
  var size: CGFloat = 40
  var fill: AnyShapeStyle = AnyShapeStyle(.ultraThinMaterial)

  var body: some View {
    Image(systemName: symbol)
      .font(.system(size: size * 0.4, weight: .semibold))
      .frame(width: size, height: size)
      .background(fill, in: Circle())
      .contentShape(Circle())
  }
}

struct ItemCoverWash: View {
  let url: URL

  var body: some View {
    AsyncImage(url: url) { phase in
      if let image = phase.image { image.resizable().scaledToFill() } else { Color.clear }
    }
    .frame(height: 460).frame(maxWidth: .infinity)
    .blur(radius: 40).opacity(0.7)
    .clipped()
    .mask(LinearGradient(colors: [.black, .clear], startPoint: .top, endPoint: .bottom))
    .accessibilityHidden(true)
  }
}

struct ItemPlaceRow: View {
  let pin: EditablePlace
  let palette: HomeChromePalette
  @Environment(\.copy) private var copy
  @State private var mapsUnavailable = false

  private var coordinate: CLLocationCoordinate2D? {
    guard let lat = pin.lat, let lng = pin.lng else { return nil }
    return .init(latitude: lat, longitude: lng)
  }

  var body: some View {
    HStack(spacing: 12) {
      thumbnail
      VStack(alignment: .leading, spacing: 2) {
        Text(pin.name).font(.subheadline.bold()).lineLimit(2)
        if let city = pin.city { Text(city).font(.caption.weight(.semibold)).foregroundStyle(palette.muted) }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .accessibilityElement(children: .combine)
      if let coordinate {
        Button {
          let item = MKMapItem(placemark: MKPlacemark(coordinate: coordinate))
          item.name = pin.name
          mapsUnavailable = !item.openInMaps()
        } label: {
          ItemRoundButton(symbol: "location.fill", fill: AnyShapeStyle(palette.background))
            .frame(minWidth: 44, minHeight: 44)
        }
        .buttonStyle(HomeChromePressStyle())
        .foregroundStyle(palette.foreground)
        .accessibilityLabel(copy("plan.openMapsFor", ["name": pin.name]))
      }
    }
    .padding(10)
    .frame(maxWidth: .infinity, alignment: .leading)
    .pill(palette, radius: 30)
    .alert(copy("common.unavailable"), isPresented: $mapsUnavailable) { Button(copy("common.close")) {} }
  }

  private var thumbnail: some View {
    TeardropPin().fill(palette.primaryText, style: FillStyle(eoFill: true)).frame(width: 15, height: 20)
      .frame(width: 52, height: 52)
      .background(palette.background)
    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    .accessibilityHidden(true)
  }
}

struct ItemMapCard: View {
  let pins: [EditablePlace]

  var body: some View {
    Map {
      ForEach(Array(pins.enumerated()), id: \.offset) { _, pin in
        if let lat = pin.lat, let lng = pin.lng { Marker(pin.name, coordinate: .init(latitude: lat, longitude: lng)) }
      }
    }
    .frame(height: 220)
    .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
  }
}

struct SwipeBackWhenBarHidden: UIViewControllerRepresentable {
  final class Controller: UIViewController {
    private var saved: UIGestureRecognizerDelegate?

    override func viewDidAppear(_ animated: Bool) {
      super.viewDidAppear(animated)
      guard let recognizer = navigationController?.interactivePopGestureRecognizer else { return }
      saved = recognizer.delegate
      recognizer.delegate = nil
    }

    override func viewWillDisappear(_ animated: Bool) {
      super.viewWillDisappear(animated)
      navigationController?.interactivePopGestureRecognizer?.delegate = saved
    }
  }

  func makeUIViewController(context: Context) -> Controller { Controller() }
  func updateUIViewController(_ controller: Controller, context: Context) {}
}
