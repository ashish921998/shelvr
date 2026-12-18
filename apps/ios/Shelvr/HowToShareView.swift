import ShelvrKit
import SwiftUI

struct HowToShareView: View {
  let open: (String) -> Void
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette

  private enum Glyph { case symbol(String), shelvr }

  private static let fan = ["tiktok", "instagram", "camera", "google-maps"]

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: ShelvrStyle.Space.focus) {
        header
        steps
        sources
        actions
      }
      .padding(.horizontal, ShelvrStyle.Space.screen)
      .padding(.top, ShelvrStyle.Space.related)
      .padding(.bottom, ShelvrStyle.Space.focus)
    }
    .background(palette.background.ignoresSafeArea())
    .navigationTitle(copy("addSheet.howToShare"))
  }

  private var header: some View {
    VStack(alignment: .leading, spacing: ShelvrStyle.Space.row) {
      HStack(spacing: -10) {
        ForEach(Array(Self.fan.enumerated()), id: \.offset) { index, name in
          FirstRunPicture(name: "source-" + name, ext: "png")
            .frame(width: 40, height: 40)
            .clipShape(.rect(cornerRadius: ShelvrStyle.Radius.tile, style: .continuous))
            .overlay { RoundedRectangle(cornerRadius: ShelvrStyle.Radius.tile, style: .continuous).strokeBorder(palette.background, lineWidth: 2) }
            .rotationEffect(.degrees(index.isMultiple(of: 2) ? -6 : 6))
            .zIndex(Double(Self.fan.count - index))
        }
      }
      .padding(.leading, 4)
      .accessibilityHidden(true)
      Text(copy("howToShare.title")).font(.title2.bold()).tracking(-0.4)
        .foregroundStyle(palette.foreground)
        .accessibilityAddTraits(.isHeader)
      Text(copy("howToShare.lead")).font(.subheadline)
        .foregroundStyle(palette.muted)
        .fixedSize(horizontal: false, vertical: true)
    }
  }

  private var steps: some View {
    VStack(spacing: 0) {
      step(1, .symbol("square.and.arrow.up"), "howToShare.share", "howToShare.shareBody")
      Divider().padding(.leading, 76)
      step(2, .symbol("ellipsis"), "howToShare.more", "howToShare.moreBody")
      Divider().padding(.leading, 76)
      step(3, .shelvr, "howToShare.pick", "howToShare.pickBody")
    }
    .padding(.vertical, ShelvrStyle.Space.tight)
    .pill(palette)
  }

  private func step(_ number: Int, _ glyph: Glyph, _ title: String, _ detail: String) -> some View {
    HStack(spacing: ShelvrStyle.Space.inset) {
      ZStack(alignment: .topLeading) {
        Group {
          switch glyph {
          case .symbol(let name):
            Image(systemName: name).font(.title2.weight(.semibold))
              .foregroundStyle(palette.primaryText)
              .frame(width: 48, height: 48)
              .background(palette.well, in: .rect(cornerRadius: ShelvrStyle.Radius.tile, style: .continuous))
          case .shelvr:
            FirstRunPicture(name: "first-run-icon", ext: "png")
              .frame(width: 48, height: 48)
              .clipShape(.rect(cornerRadius: ShelvrStyle.Radius.tile, style: .continuous))
          }
        }
        .padding(6)
        Text(number, format: .number).font(.caption2.bold()).monospacedDigit()
          .foregroundStyle(palette.onHoney)
          .frame(width: 20, height: 20)
          .background(palette.honey, in: .circle)
          .overlay { Circle().strokeBorder(palette.frame, lineWidth: 2) }
      }
      .accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 2) {
        Text(copy(title)).font(.headline).foregroundStyle(palette.foreground)
        Text(copy(detail)).font(.subheadline).foregroundStyle(palette.muted)
          .fixedSize(horizontal: false, vertical: true)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .padding(.horizontal, ShelvrStyle.Space.row)
    .padding(.vertical, ShelvrStyle.Space.related)
    .accessibilityElement(children: .combine)
  }

  private var sources: some View {
    VStack(alignment: .leading, spacing: ShelvrStyle.Space.related) {
      Text(copy("howToShare.sourcesTitle")).font(.subheadline.bold())
        .foregroundStyle(palette.muted)
        .accessibilityAddTraits(.isHeader)
      VStack(spacing: 0) {
        source("tiktok", "TikTok", copy("howToShare.tiktokBody"))
        Divider().padding(.leading, 76)
        source("instagram", "Instagram", copy("howToShare.instagramBody"))
        Divider().padding(.leading, 76)
        source("camera", copy("howToShare.screenshot"), copy("howToShare.screenshotBody"))
        Divider().padding(.leading, 76)
        source("google-maps", "Google Maps", copy("howToShare.mapsBody"))
      }
      .padding(.vertical, ShelvrStyle.Space.tight)
      .pill(palette)
    }
  }

  private func source(_ icon: String, _ title: String, _ detail: String) -> some View {
    TileRow(title: title, titleLines: nil, subtitle: detail, subtitleLines: nil, palette: palette) {
      FirstRunPicture(name: "source-" + icon, ext: "png")
    } trailing: {
      EmptyView()
    }
    .foregroundStyle(palette.foreground)
    .padding(.horizontal, ShelvrStyle.Space.row)
    .padding(.vertical, ShelvrStyle.Space.related)
  }

  private var actions: some View {
    VStack(spacing: ShelvrStyle.Space.related) {
      Button { open("/photo") } label: {
        Label(copy("howToShare.addScreenshot"), systemImage: "photo.on.rectangle")
          .font(.headline)
          .frame(maxWidth: .infinity, minHeight: ShelvrStyle.compactPrimaryHeight - 14)
      }
      .inkButton(palette)
      Button { open("/add") } label: {
        Label(copy("addSheet.pasteLink"), systemImage: "link")
          .font(.subheadline.bold())
          .foregroundStyle(palette.primaryText)
          .frame(maxWidth: .infinity, minHeight: ShelvrStyle.hitTarget)
      }
      .buttonStyle(HomeChromePressStyle())
    }
  }
}
