import ShelvrKit
import SwiftUI

private let filler = "Saved place title here"

struct SkeletonSaveRows: View {
  enum Style { case save, trip, featured(HomeChromePalette) }

  var count = 6
  var style = Style.save
  @Environment(\.copy) private var copy

  var body: some View {
    ForEach(0..<count, id: \.self) { index in
      row.skeleton(announce: index == 0, label: copy("common.loading"))
    }
  }

  @ViewBuilder private var row: some View {
    switch style {
    case .save:
      HStack {
        thumbnail(48, corner: 14)
        VStack(alignment: .leading) {
          Text(verbatim: filler).lineLimit(2)
          Text(verbatim: "City name").font(.caption)
        }
      }
    case .trip:
      HStack {
        thumbnail(64, corner: 8)
        VStack(alignment: .leading) {
          Text(verbatim: filler).font(.headline)
          Text(verbatim: "City name · Date").font(.subheadline)
        }
      }
    case .featured(let palette):
      HStack(spacing: 12) {
        thumbnail(56, corner: 14)
        VStack(alignment: .leading, spacing: 4) {
          Text(verbatim: filler).lineLimit(2).font(.body.bold())
          Text(verbatim: "City name").font(.caption.weight(.semibold))
        }
      }
      .padding(10)
      .frame(maxWidth: .infinity, alignment: .leading)
      .pill(palette)
    }
  }

  private func thumbnail(_ size: CGFloat, corner: CGFloat) -> some View {
    RoundedRectangle(cornerRadius: corner, style: .continuous).fill(.secondary.opacity(0.2)).frame(width: size, height: size)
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

struct SkeletonCityPlaces: View {
  let palette: HomeChromePalette
  var showsMedia = true

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 12) {
        if showsMedia { block(height: 200, corner: 24) }
        Text(verbatim: "12 places · 3 visited").font(.caption.weight(.semibold))
          .redacted(reason: .placeholder).accessibilityHidden(true)
        if showsMedia { block(height: 220, corner: 20) }
        SkeletonSaveRows(count: 4, style: .featured(palette))
      }
      .padding(.horizontal, 20).padding(.vertical, 12)
    }.scrollDisabled(true)
  }

  private func block(height: CGFloat, corner: CGFloat) -> some View {
    RoundedRectangle(cornerRadius: corner, style: .continuous).fill(palette.frame)
      .frame(height: height).accessibilityHidden(true)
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
