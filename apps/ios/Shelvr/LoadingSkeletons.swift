import ShelvrKit
import SwiftUI

private let filler = "Saved place title here"

struct SkeletonSaveRows: View {
  var count = 6
  var featured = false
  @Environment(\.copy) private var copy

  var body: some View {
    ForEach(0..<count, id: \.self) { index in
      HStack(spacing: featured ? 12 : nil) {
        RoundedRectangle(cornerRadius: featured ? 12 : 8).fill(.secondary.opacity(0.2))
          .frame(width: featured ? 62 : 48, height: featured ? 62 : 48)
        VStack(alignment: .leading, spacing: featured ? 4 : nil) {
          Text(verbatim: filler).font(featured ? .custom("Satoshi-Bold", size: 16, relativeTo: .body) : .body)
          Text(verbatim: "City name").font(featured ? .custom("Satoshi-Regular", size: 13, relativeTo: .caption) : .caption)
        }
      }
      .padding(featured ? 10 : 0)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(featured ? Color.secondary.opacity(0.06) : .clear, in: RoundedRectangle(cornerRadius: 16))
      .skeleton(announce: index == 0, label: copy("common.loading"))
    }
  }
}

struct SkeletonCityGrid: View {
  @Environment(\.copy) private var copy

  var body: some View {
    ScrollView {
      LazyVGrid(columns: [.init(.adaptive(minimum: 145))], spacing: 16) {
        ForEach(0..<6, id: \.self) { index in
          VStack(alignment: .leading) {
            Color.secondary.opacity(0.12).frame(height: 140).clipShape(.rect(cornerRadius: 10))
            Text(verbatim: "City name").font(.headline)
            Text(verbatim: "12").font(.caption)
          }
          .skeleton(announce: index == 0, label: copy("common.loading"))
        }
      }.padding()
    }.scrollDisabled(true)
  }
}

private extension View {
  @ViewBuilder func skeleton(announce: Bool, label: String) -> some View {
    let redacted = self.redacted(reason: .placeholder).allowsHitTesting(false)
    if announce {
      redacted.accessibilityElement(children: .ignore).accessibilityLabel(label)
    } else {
      redacted.accessibilityHidden(true)
    }
  }
}
