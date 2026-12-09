import SwiftUI

struct SaveSourceIcons: View {
  @Environment(\.accessibilityReduceMotion) private var reduced
  private static let tiles: [(name: String, x: CGFloat, y: CGFloat, tilt: Double)] = [
    ("tiktok", 1, 0, 10), ("instagram", 0, 0.3, -9), ("google-maps", 1, 0.68, 7), ("safari", 0, 0.84, -6),
  ]
  private static let side: CGFloat = 52

  var body: some View {
    GeometryReader { box in
      TimelineView(.animation(minimumInterval: 1.0 / 30, paused: reduced)) { context in
        let time = reduced ? 0 : context.date.timeIntervalSinceReferenceDate
        ForEach(Array(Self.tiles.enumerated()), id: \.offset) { index, tile in
          FirstRunPicture(name: "source-" + tile.name, ext: "png")
            .frame(width: Self.side, height: Self.side)
            .clipShape(.rect(cornerRadius: Self.side * 0.23, style: .continuous))
            .shadow(color: .black.opacity(0.18), radius: 8, y: 5)
            .rotationEffect(.degrees(tile.tilt))
            .position(x: tile.x * box.size.width + (tile.x == 0 ? 4 : -4),
              y: tile.y * box.size.height + (tile.y == 0 ? 2 : 0) + 4 * sin(time * 1.6 + Double(index) * 1.7))
        }
      }
    }
    .allowsHitTesting(false)
    .accessibilityHidden(true)
  }
}
