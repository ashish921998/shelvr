import ShelvrKit
import SwiftUI

private let filler = "Saved place title here"

struct SkeletonSaveRows: View {
  enum Style { case save, recent, trip, card(radius: CGFloat) }

  var count = 6
  var style = Style.save
  @Environment(\.copy) private var copy

  var body: some View {
    ForEach(0..<count, id: \.self) { index in
      row(index).skeleton(announce: index == 0, label: copy("common.loading"))
    }
  }

  @ViewBuilder private func row(_ index: Int) -> some View {
    switch style {
    case .save:
      HStack {
        thumbnail(48, corner: 14)
        VStack(alignment: .leading) {
          Text(verbatim: filler).lineLimit(2)
          Text(verbatim: "City name").font(.caption)
        }
      }
    case .recent:
      HStack(spacing: ShelvrStyle.Space.row) {
        thumbnail(64, corner: ShelvrStyle.Radius.tile)
        VStack(alignment: .leading, spacing: ShelvrStyle.Space.tight) {
          Text(verbatim: filler).font(.headline).lineLimit(2)
          Text(verbatim: "City name").font(.caption)
        }
      }
    case .trip where index == 0:
      RoundedRectangle(cornerRadius: ShelvrStyle.Radius.card, style: .continuous).fill(.secondary.opacity(0.2)).frame(height: 230)
    case .trip:
      HStack(spacing: ShelvrStyle.Space.row) {
        thumbnail(96, corner: ShelvrStyle.Radius.tile)
        VStack(alignment: .leading, spacing: ShelvrStyle.Space.tight) {
          Text(verbatim: "Date range").font(.subheadline)
          Text(verbatim: "City trip").font(.title3)
          Text(verbatim: "3 days · 4 stops").font(.subheadline)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    case .card(let radius):
      SaveCard(save: .placeholder(title: filler, city: "City name"), radius: radius)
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
  var showsPhoto = true
  @Environment(\.copy) private var copy

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 0) {
        if showsPhoto { palette.frame.frame(height: CityPlacesView.heroHeight).accessibilityHidden(true) }
        VStack(alignment: .leading, spacing: ShelvrStyle.Space.focus) {
          VStack(alignment: .leading, spacing: ShelvrStyle.Space.related) {
            Text(verbatim: "City name").displayFont(.title)
            Text(verbatim: "12 places · 3 visited").font(.caption.weight(.semibold))
          }
          .redacted(reason: .placeholder).accessibilityHidden(true)
          block(height: 76, corner: ShelvrStyle.Radius.action)
          LazyVGrid(columns: [GridItem(.flexible(), spacing: ShelvrStyle.Space.row), GridItem(.flexible())],
            spacing: ShelvrStyle.Space.screen) {
            ForEach(0..<4, id: \.self) { _ in
              palette.frame.aspectRatio(1.1, contentMode: .fit)
                .clipShape(.rect(cornerRadius: ShelvrStyle.Radius.card, style: .continuous))
                .accessibilityHidden(true)
            }
          }
        }
        .padding(.horizontal, ShelvrStyle.Space.screen)
        .padding(.top, showsPhoto ? ShelvrStyle.Space.focus : ShelvrStyle.Space.related)
        .background {
          if showsPhoto {
            UnevenRoundedRectangle(topLeadingRadius: ShelvrStyle.Radius.story, topTrailingRadius: ShelvrStyle.Radius.story,
              style: .continuous).fill(palette.background)
          }
        }
        .padding(.top, showsPhoto ? -ShelvrStyle.Radius.story : 0)
      }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(copy("common.loading"))
    }
    .scrollDisabled(true)
    .ignoresSafeArea(.container, edges: showsPhoto ? Edge.Set.top : Edge.Set())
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
