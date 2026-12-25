import SwiftUI

struct LaunchView: View {
  let finish: () -> Void
  @Environment(\.palette) private var palette
  @Environment(\.accessibilityReduceMotion) private var reduced
  @State private var photo: UIImage?
  @State private var shelved = false
  @State private var open = false

  private static let side: CGFloat = 180
  private static let cities = ["bali", "bangkok", "barcelona", "copenhagen", "istanbul", "lisbon", "miami", "new-york", "singapore", "tokyo"]

  var body: some View {
    GeometryReader { screen in
      let zoom = open ? screen.size.height / (Self.side / 6) : 1
      ZStack {
        shelves
          .scaleEffect(zoom)
          .animation(.easeOut(duration: 0.3).delay(0.3)) { $0.opacity(open ? 0 : 1) }
        MarkWindow(side: Self.side, zoom: zoom)
          .fill(palette.honey, style: FillStyle(eoFill: true))
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .compositingGroup()
    }
    .ignoresSafeArea()
    .allowsHitTesting(!open)
    .accessibilityHidden(true)
    .task {
      do {
        if reduced { try await Task.sleep(for: .seconds(0.4)) } else { try await play() }
        finish()
      } catch {}
    }
  }

  private func play() async throws {
    if let city = Self.cities.randomElement(), let url = Bundle.main.url(forResource: "library-city-" + city, withExtension: "jpg") {
      photo = await UIImage(contentsOfFile: url.path)?.byPreparingForDisplay()
    }
    try await Task.sleep(for: .seconds(0.1))
    shelved = true
    try await Task.sleep(for: .seconds(0.8))
    withAnimation(.timingCurve(0.65, 0, 0.8, 0.1, duration: 0.55)) { open = true }
    try await Task.sleep(for: .seconds(0.6))
  }

  private var shelves: some View {
    VStack(spacing: 0) {
      ForEach(0..<3) { shelf in
        ZStack {
          if let photo {
            Image(uiImage: photo).resizable().scaledToFill()
              .frame(width: Self.side, height: Self.side)
              .offset(y: Self.side / 3 * CGFloat(1 - shelf))
          }
        }
        .frame(width: Self.side, height: Self.side / 3)
        .clipped()
        .offset(x: shelved ? 0 : shelf == 1 ? Self.side : -Self.side)
        .animation(.smooth(duration: 0.42).delay(Double(shelf) * 0.1), value: shelved)
      }
    }
    .background(palette.onHoney)
  }
}

private nonisolated struct MarkWindow: Shape {
  let side: CGFloat
  var zoom: CGFloat

  var animatableData: CGFloat {
    get { zoom }
    set { zoom = newValue }
  }

  private static let corners: [(x: CGFloat, y: CGFloat, radius: CGFloat)] = [
    (36, 0, 5), (36, 21, 5), (12, 21, 0), (12, 26, 0), (35, 26, 5), (35, 36, 5),
    (0, 36, 5), (0, 15, 5), (24, 15, 0), (24, 10, 0), (1, 10, 5), (1, 0, 5),
  ]

  func path(in rect: CGRect) -> Path {
    var mark = Path()
    mark.move(to: CGPoint(x: 18, y: 0))
    for (index, corner) in Self.corners.enumerated() {
      let next = Self.corners[(index + 1) % Self.corners.count]
      mark.addArc(tangent1End: CGPoint(x: corner.x, y: corner.y),
        tangent2End: CGPoint(x: next.x, y: next.y), radius: corner.radius)
    }
    mark.closeSubpath()
    let scale = side / 36 * zoom
    var window = Path(rect)
    window.addPath(mark, transform: CGAffineTransform(translationX: rect.midX, y: rect.midY)
      .scaledBy(x: scale, y: scale).translatedBy(x: -18, y: -18))
    return window
  }
}

#Preview { LaunchView {} }
