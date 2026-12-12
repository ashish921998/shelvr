import ShelvrKit
import SwiftUI

struct MapPlacesPanel: View {
  let places: [MapPlace]
  let selected: MapPlace?
  let visited: Set<String>
  let listHeight: CGFloat
  let palette: HomeChromePalette
  @Binding var expanded: Bool
  let open: (MapPlace) -> Void
  @Environment(\.copy) private var copy

  var body: some View {
    VStack(spacing: 0) {
      grabber
      if expanded {
        ScrollView {
          LazyVStack(spacing: 0) {
            ForEach(listed) { place in row(place) }
          }
          .padding(.bottom, 8)
        }
        .scrollBounceBehavior(.basedOnSize)
        .frame(height: listHeight)
      } else if let place = selected ?? places.first {
        row(place).padding(.bottom, 6)
      } else {
        placeholderRow.padding(.bottom, 6)
      }
    }
    .frame(maxWidth: .infinity)
    .background(palette.background,
      in: UnevenRoundedRectangle(topLeadingRadius: 28, topTrailingRadius: 28, style: .continuous))
    .shadow(color: palette.shadow.opacity(0.16), radius: 10, y: -2)
    .animation(.snappy, value: expanded)
  }

  private var listed: [MapPlace] {
    guard let selected, !places.contains(where: { $0.id == selected.id }) else { return places }
    return [selected] + places
  }

  private var grabber: some View {
    Button { withAnimation(.snappy) { expanded.toggle() } } label: {
      Capsule().fill(palette.muted.opacity(0.45)).frame(width: 36, height: 5)
        .frame(maxWidth: .infinity, minHeight: 24)
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .simultaneousGesture(DragGesture(minimumDistance: 12).onEnded { drag in
      guard abs(drag.translation.height) > 30 else { return }
      withAnimation(.snappy) { expanded = drag.translation.height < 0 }
    })
    .accessibilityLabel(copy(expanded ? "common.hide" : "cityMap.showList"))
  }

  private var placeholderRow: some View {
    HStack(spacing: 12) {
      Color.clear.frame(width: 48, height: 48)
      VStack(alignment: .leading, spacing: 2) {
        Text(verbatim: " ").font(.subheadline.bold())
        Text(verbatim: " ").font(.caption.weight(.semibold))
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .padding(.horizontal, 20).padding(.vertical, 6)
    .accessibilityHidden(true)
  }

  private func row(_ place: MapPlace) -> some View {
    Button { open(place) } label: {
      HStack(spacing: 12) {
        MapPlaceThumbnail(place: place, palette: palette).id(place.id)
          .frame(width: 48, height: 48)
          .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
          .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 2) {
          Text(place.name).font(.subheadline.bold()).lineLimit(1)
          if let detail = place.listDetail(visited: visited.contains(place.id), copy: copy) {
            Text(detail).font(.caption.weight(.semibold)).foregroundStyle(palette.muted).lineLimit(1)
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        Image(systemName: "chevron.right").font(.system(size: 13, weight: .bold)).foregroundStyle(palette.muted)
          .accessibilityHidden(true)
      }
      .padding(.horizontal, 20).padding(.vertical, 6)
      .background(place.id == selected?.id && expanded ? palette.surface : .clear)
      .contentShape(Rectangle())
    }
    .buttonStyle(HomeChromePressStyle())
    .foregroundStyle(palette.foreground)
    .accessibilityElement(children: .combine)
  }
}

extension MapPlace {
  func listDetail(visited: Bool, copy: Copy) -> String? {
    let kind = [emoji, MapPinPalette.primaryKind(for: self).map { copy($0.labelKey) }].compactMap { $0 }
    let status = !isSaved ? copy("tripPlanner.badgeSuggested") : visited ? copy("passport.wentNoDate") : nil
    let parts = [kind.isEmpty ? nil : kind.joined(separator: " "), status].compactMap { $0 }
    return parts.isEmpty ? nil : parts.joined(separator: " · ")
  }
}

struct MapPlaceThumbnail: View {
  let place: MapPlace
  let palette: HomeChromePalette
  @State private var image: UIImage?

  var body: some View {
    let source = place.photo.map(PlacePhotos.Source.url) ?? .lookAround(place)
    Group {
      if let image = image ?? PlacePhotos.shared.cached(source) {
        Image(uiImage: image).resizable().scaledToFill()
      } else {
        icon
      }
    }
    .task(id: source.id) {
      image = PlacePhotos.shared.cached(source)
      let loaded = await PlacePhotos.shared.photo(for: source)
      if !Task.isCancelled { image = loaded }
    }
  }

  @ViewBuilder private var icon: some View {
    if let kind = MapPinPalette.primaryKind(for: place) {
      Image(systemName: kind.mapSymbol)
        .font(.system(size: 18, weight: .semibold))
        .foregroundStyle(Color(uiColor: MapPinPalette.color(for: kind)))
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(palette.surface)
    } else {
      HomeMapBadge(palette: palette, side: 48)
    }
  }
}

extension PlaceKind {
  var mapSymbol: String {
    switch self {
    case .food: "fork.knife"
    case .coffee: "cup.and.saucer.fill"
    case .dessert: "birthday.cake.fill"
    case .drinks: "wineglass.fill"
    case .dateNight: "heart.fill"
    case .activities: "ticket.fill"
    case .shopping: "bag.fill"
    case .stay: "bed.double.fill"
    }
  }
}
