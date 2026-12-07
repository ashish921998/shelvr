import SwiftUI

struct SaveSourceIcons: View {
  private static let names = ["notes", "substack", "camera", "instagram", "google-maps", "messages", "tiktok", "safari"]
  private static let spacing: CGFloat = 8

  var body: some View {
    let gaps = CGFloat(Self.names.count - 1)
    let middle = gaps / 2
    GeometryReader { box in
      let tile = min(48, max(0, (box.size.width - Self.spacing * gaps) / CGFloat(Self.names.count)))
      HStack(spacing: Self.spacing) {
        ForEach(Array(Self.names.enumerated()), id: \.offset) { index, name in
          let step = CGFloat(index) - middle
          FirstRunPicture(name: "source-" + name, ext: "png")
            .frame(width: tile, height: tile)
            .clipShape(.rect(cornerRadius: tile * 0.23, style: .continuous))
            .shadow(color: .black.opacity(0.14), radius: 5, y: 3)
            .rotationEffect(.degrees(step * 6))
            .offset(y: step * step * 2.5)
        }
      }.fixedSize().frame(width: box.size.width).padding(.top, 6)
    }
    .frame(height: 60 + middle * middle * 2.5 + 8)
    .accessibilityHidden(true)
  }
}
