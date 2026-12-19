import ShelvrKit
import SwiftUI

struct AddSpotsView: View {
  let open: (String) -> Void
  @Environment(\.copy) private var copy
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.palette) private var palette
  @Environment(\.dismiss) private var dismiss
  @State private var height: CGFloat = 640

  var body: some View {
    let columns = Array(repeating: GridItem(.flexible(), spacing: 10), count: typeSize.isAccessibilitySize ? 1 : 3)
    ScrollView {
      VStack(spacing: 16) {
        Text(copy("addSheet.title")).displayFont(.title)
          .multilineTextAlignment(.center)
          .accessibilityAddTraits(.isHeader)
          .padding(.top, 12)

        Button { open("/add-place") } label: {
          HStack(spacing: 16) {
            ClayArtwork(icon: .pin, side: 64)
            VStack(alignment: .leading, spacing: 2) {
              Text(copy("placeSearch.title")).font(.title3.bold()).foregroundStyle(palette.foreground)
              Text(copy("addSheet.placeHint")).font(.subheadline).foregroundStyle(palette.muted)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            chevron
          }
          .padding(16)
          .card(palette)
        }
        .buttonStyle(HomeChromePressStyle())

        LazyVGrid(columns: columns, spacing: 10) {
          tile("/add", "addSheet.pasteLink") { symbol("link") }
          tile("/photo", "item.photo") { symbol("photo") }
          tile("/add", "addSheet.googleMapsList") { ClayArtwork(icon: .map, side: 48) }
        }

        VStack(spacing: 8) {
          Text(copy("addSheet.organize")).font(.subheadline).foregroundStyle(palette.muted)
            .accessibilityAddTraits(.isHeader)
          VStack(spacing: 0) {
            row("/new-shared-list", "sharedLists.newTitle") { symbol("person.2", side: 40) }
            Rectangle().fill(palette.border).frame(height: 1).padding(.leading, 72)
            row("/new-trip", "homePlaces.planTrip") { ClayArtwork(icon: .trip, side: 40) }
          }
          .card(palette)
        }

        Button { dismiss() } label: {
          Image(systemName: "xmark").font(.title2.weight(.bold))
            .foregroundStyle(palette.foreground)
            .frame(width: 64, height: 64)
            .background(palette.surface, in: Circle())
            .shadow(color: palette.shadow.opacity(0.16), radius: 10, y: 4)
        }
        .buttonStyle(HomeChromePressStyle())
        .accessibilityLabel(copy("common.close"))
        .padding(.top, 4)
      }
      .padding(.horizontal, 20)
      .padding(.top, 8)
      .padding(.bottom, 16)
      .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
    }
    .scrollBounceBehavior(.basedOnSize)
    .presentationDetents([.height(height), .large])
    .presentationDragIndicator(.hidden)
    .presentationBackground(palette.background)
  }

  private var chevron: some View {
    Image(systemName: "chevron.right").font(.system(size: 13, weight: .bold))
      .foregroundStyle(palette.muted)
      .accessibilityHidden(true)
  }

  private func symbol(_ name: String, side: CGFloat = 48) -> some View {
    Image(systemName: name).font(.system(size: side * 0.45, weight: .semibold))
      .foregroundStyle(palette.primaryText)
      .frame(width: side, height: side)
      .background(palette.well, in: RoundedRectangle(cornerRadius: side * 0.28, style: .continuous))
      .accessibilityHidden(true)
  }

  private func tile(_ route: String, _ title: String, @ViewBuilder icon: () -> some View) -> some View {
    Button { open(route) } label: {
      VStack(spacing: 10) {
        icon()
        Text(copy(title)).font(.subheadline.weight(.medium))
          .foregroundStyle(palette.foreground)
          .multilineTextAlignment(.center)
          .fixedSize(horizontal: false, vertical: true)
      }
      .frame(maxWidth: .infinity, minHeight: 116)
      .padding(.horizontal, 8)
      .padding(.vertical, 12)
      .card(palette)
    }
    .buttonStyle(HomeChromePressStyle())
  }

  private func row(_ route: String, _ title: String, @ViewBuilder icon: () -> some View) -> some View {
    Button { open(route) } label: {
      HStack(spacing: 16) {
        icon()
        Text(copy(title)).font(.body.weight(.medium)).foregroundStyle(palette.foreground)
          .frame(maxWidth: .infinity, alignment: .leading)
        chevron
      }
      .padding(.horizontal, 16)
      .padding(.vertical, 12)
      .contentShape(Rectangle())
    }
    .buttonStyle(HomeChromePressStyle())
  }
}

private extension View {
  func card(_ palette: HomeChromePalette) -> some View {
    background(palette.surface, in: RoundedRectangle(cornerRadius: ShelvrStyle.Radius.card, style: .continuous))
  }
}
