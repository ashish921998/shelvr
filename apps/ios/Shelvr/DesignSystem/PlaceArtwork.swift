import ShelvrKit
import SwiftUI

struct PlaceArtwork: View {
  let kind: PlaceKind
  let icon: String
  var picture: String?

  var body: some View {
    Color(uiColor: MapPinPalette.color(for: kind)).opacity(0.12)
      .overlay {
        if let picture, let file = Bundle.main.url(forResource: picture, withExtension: "jpg"),
          let image = UIImage(contentsOfFile: file.path) {
          Image(uiImage: image).resizable().scaledToFill()
        } else {
          Text(icon).font(.system(size: 27))
        }
      }
      .accessibilityHidden(true)
  }
}

struct PlacePinGlyph: View {
  var width: CGFloat = 15

  var body: some View {
    TeardropPin().fill(style: FillStyle(eoFill: true)).frame(width: width, height: width * 4 / 3)
      .accessibilityHidden(true)
  }
}

private nonisolated struct TeardropPin: Shape {
  func path(in rect: CGRect) -> Path {
    let radius = rect.width / 2
    let center = CGPoint(x: rect.midX, y: rect.minY + radius)
    let tip = CGPoint(x: rect.midX, y: rect.maxY)
    let spread = acos(radius / (tip.y - center.y))
    var path = Path()
    path.move(to: tip)
    path.addRelativeArc(center: center, radius: radius, startAngle: .radians(.pi / 2 + spread),
      delta: .radians(2 * .pi - 2 * spread))
    path.closeSubpath()
    let hole = radius * 0.38
    path.addEllipse(in: CGRect(x: center.x - hole, y: center.y - hole, width: hole * 2, height: hole * 2))
    return path
  }
}
