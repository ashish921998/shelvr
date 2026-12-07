import SwiftUI

struct SaveSourceIcons: View {
  private static let names = ["notes", "substack", "camera", "instagram", "google-maps", "messages", "tiktok", "safari"]

  var body: some View {
    let middle = CGFloat(Self.names.count - 1) / 2
    Color.clear.frame(height: 60 + middle * middle * 2.5 + 8)
      .overlay(alignment: .top) {
        HStack(spacing: 8) {
          ForEach(Array(Self.names.enumerated()), id: \.offset) { index, name in
            let step = CGFloat(index) - middle
            FirstRunPicture(name: "source-" + name, ext: "png")
              .frame(width: 48, height: 48)
              .clipShape(.rect(cornerRadius: 11, style: .continuous))
              .shadow(color: .black.opacity(0.14), radius: 5, y: 3)
              .rotationEffect(.degrees(step * 6))
              .offset(y: step * step * 2.5)
          }
        }.fixedSize().padding(.top, 6)
      }
      .accessibilityHidden(true)
  }
}
