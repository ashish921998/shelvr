import SwiftUI

struct SaveSourceIcons: View {
  @Environment(\.accessibilityReduceMotion) private var reduced
  private static let names = ["notes", "substack", "camera", "instagram", "google-maps", "messages", "tiktok", "safari"]
  private static let period: Double = 20

  var body: some View {
    GeometryReader { box in
      TimelineView(.animation(minimumInterval: 1.0 / 60, paused: reduced)) { context in
        let turn = reduced ? 0 : context.date.timeIntervalSinceReferenceDate / Self.period
        ZStack {
          ForEach(Array(Self.names.enumerated()), id: \.offset) { index, name in
            tile(name, index: index, turn: turn, width: box.size.width)
          }
        }.frame(width: box.size.width, height: box.size.height, alignment: .top)
      }
    }
    .frame(height: 96)
    .accessibilityHidden(true)
  }

  private func tile(_ name: String, index: Int, turn: Double, width: CGFloat) -> some View {
    let count = CGFloat(Self.names.count)
    let half = max(width / 2, 1)
    let pitch = reduced ? width / count : max(64, width / 5.6)
    let place = (CGFloat(index) + 0.5) / count + CGFloat(turn)
    let x = (place - place.rounded(.down) - 0.5) * pitch * count
    let far = min(abs(x) / half, 1)
    let full = min(58, pitch * 0.9)
    let side = full * (reduced ? 1 : 1 - 0.34 * far)
    return FirstRunPicture(name: "source-" + name, ext: "png")
      .frame(width: side, height: side)
      .clipShape(.rect(cornerRadius: side * 0.23, style: .continuous))
      .shadow(color: .black.opacity(0.16), radius: side * 0.12, y: side * 0.07)
      .frame(height: full)
      .rotationEffect(.degrees(Double(x / half) * 12))
      .opacity(reduced ? 1 : Double(min(max((half + 6 - abs(x)) / 44, 0), 1)))
      .offset(x: x, y: 6 + far * far * 26)
      .zIndex(Double(-abs(x)))
  }
}
