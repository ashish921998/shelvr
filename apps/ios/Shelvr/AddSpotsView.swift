import ShelvrKit
import SwiftUI

struct AddSpotsView: View {
  let open: (String) -> Void
  @Environment(\.copy) private var copy
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.palette) private var palette

  var body: some View {
    let columns = Array(repeating: GridItem(.flexible(), spacing: 8), count: typeSize.isAccessibilitySize ? 1 : 2)
    ScrollView {
      VStack(alignment: .leading, spacing: 16) {
        row("/add", "addSheet.pasteLink", detail: copy("addSheet.pasteLinkHint"), symbol: "link", palette: palette)
        row("/add-place", "placeSearch.title", detail: nil, symbol: "mappin.and.ellipse", palette: palette)

        LazyVGrid(columns: columns, alignment: .leading, spacing: 8) {
          tile("/add", "addSheet.googleMapsList", "map", palette: palette)
          tile("/photo", "item.photo", "photo", palette: palette)
          tile("/how-to-share", "addSheet.howToShare", "play.rectangle", palette: palette)
          if Locale.preferredLanguages.first?.hasPrefix("en") == true {
            tile("/save-with-siri", "addSheet.saveWithSiri", "mic", palette: palette)
          }
        }

        VStack(alignment: .leading, spacing: 8) {
          Text(copy("addSheet.organize")).font(.subheadline.bold())
            .foregroundStyle(palette.muted)
            .accessibilityAddTraits(.isHeader)
          row("/new-shared-list", "sharedLists.newTitle", detail: nil, symbol: "person.2", palette: palette)
        }
      }
      .padding(.horizontal, 20)
      .padding(.top, 8)
      .padding(.bottom, 24)
    }
    .background(palette.background.ignoresSafeArea())
    .navigationTitle(copy("addSheet.title"))
  }

  private func tile(_ route: String, _ title: String, _ symbol: String, palette: HomeChromePalette) -> some View {
    Button { open(route) } label: {
      VStack(alignment: .leading, spacing: 8) {
        Image(systemName: symbol).font(.system(size: 21, weight: .medium))
          .foregroundStyle(palette.primaryText)
          .frame(height: 24)
          .accessibilityHidden(true)
        Text(copy(title)).font(.subheadline.bold())
          .foregroundStyle(palette.foreground)
          .fixedSize(horizontal: false, vertical: true)
      }
      .frame(maxWidth: .infinity, minHeight: 58, alignment: .topLeading)
      .padding(12)
      .pill(palette)
      .contentShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
    }
    .buttonStyle(HomeChromePressStyle())
  }

  private func row(_ route: String, _ title: String, detail: String?, symbol: String, palette: HomeChromePalette) -> some View {
    Button { open(route) } label: {
      TileRow(title: copy(title), titleLines: nil, subtitle: detail, subtitleLines: nil, palette: palette) {
        Image(systemName: symbol).font(.system(size: 20, weight: .semibold))
          .foregroundStyle(palette.primaryText)
          .frame(maxWidth: .infinity, maxHeight: .infinity)
          .background(palette.well)
      } trailing: {
        Image(systemName: "chevron.right").font(.system(size: 13, weight: .bold))
          .foregroundStyle(palette.muted)
          .padding(.trailing, 8)
          .accessibilityHidden(true)
      }
      .padding(10)
      .pill(palette, radius: 30)
      .contentShape(RoundedRectangle(cornerRadius: 30, style: .continuous))
    }
    .buttonStyle(HomeChromePressStyle())
    .foregroundStyle(palette.foreground)
  }
}
