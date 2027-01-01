import ShelvrKit
import SwiftUI

struct LibraryView: View {
  enum Screen { case saves, review }
  let screen: Screen

  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @State private var pages: [LibraryPage] = []
  @State private var requested = 1
  @State private var failures: Set<Int> = []
  @State private var attempt = 0

  private var rows: [LibrarySave] {
    var seen = Set<String>()
    return pages.flatMap(\.page).filter { seen.insert($0.id).inserted }
  }

  private var subscriptions: [String?] {
    var cursors: [String?] = [nil]
    for page in pages.prefix(requested - 1) {
      guard !page.isDone else { break }
      cursors.append(page.continueCursor)
    }
    return cursors
  }

  var body: some View {
    PaletteList { libraryRows }
    .scrollContentBackground(.hidden)
    .background(palette.background.ignoresSafeArea())
    .background {
      ZStack {
        ForEach(Array(subscriptions.enumerated()), id: \.offset) { index, cursor in
          Color.clear.task(id: Load(cursor: cursor, attempt: attempt)) {
            await load(index, cursor)
          }
        }
      }
    }
    .navigationTitle(copy(screen == .saves ? "homePlaces.allSaves" : "homePlaces.reviewTitle"))
  }

  @ViewBuilder private var libraryRows: some View {
    if pages.isEmpty && failures.isEmpty { SkeletonSaveRows() }
    if !pages.isEmpty {
      let visible = screen == .review ? rows.filter(\.needsReview) : rows
      if screen == .review && visible.isEmpty && pages.last?.isDone == true {
        ContentUnavailableView(copy("digest.emptyTitle"), systemImage: "checkmark.circle")
      } else if rows.isEmpty && screen != .review {
        ContentUnavailableView {
          Label(copy("homePlaces.emptyTitle"), systemImage: "bookmark")
        } description: {
          Text(copy("homePlaces.emptyBody"))
        } actions: {
          if let link = AppLink("/how-to-share") {
            NavigationLink(copy("addSheet.howToShare"), value: link).buttonStyle(ShelvrPrimaryStyle(compact: true, fills: false))
          }
        }
      }
      ForEach(LibrarySave.days(visible), id: \.0) { day, saves in
        Section(dayTitle(day)) {
          ForEach(saves) { save in
            let link = AppLink.item(save.id, from: "home")
            NavigationLink(value: link) { LibrarySaveRow(save: save) }
          }
        }
      }
      if let last = pages.last, !last.isDone, failures.isEmpty {
        ProgressView().onAppear { requested = pages.count + 1 }
          .id(last.continueCursor)
      }
    }
    if !failures.isEmpty { retryButton }
  }

  private var retryButton: some View {
    Button(copy("common.retry")) { failures.removeAll(); attempt += 1 }
  }

  private struct Load: Hashable { let cursor: String?; let attempt: Int }

  private func load(_ index: Int, _ cursor: String?) async {
    do {
      for try await page in backend.libraryPage(after: cursor) {
        guard !Task.isCancelled, subscriptions.indices.contains(index), subscriptions[index] == cursor else { return }
        failures.remove(index)
        if pages.count == index {
          pages.append(page)
        } else {
          if pages[index].continueCursor != page.continueCursor || page.isDone {
            pages.removeSubrange((index + 1)..<pages.count)
            failures = failures.filter { $0 <= index }
          }
          pages[index] = page
        }
      }
    } catch {
      if !Task.isCancelled, subscriptions.indices.contains(index), subscriptions[index] == cursor {
        failures.insert(index)
      }
    }
  }

  private func dayTitle(_ day: Date) -> String {
    if Calendar.current.isDateInToday(day) { return copy("homePlaces.today") }
    if Calendar.current.isDateInYesterday(day) { return copy("homePlaces.yesterday") }
    return day.formatted(date: .abbreviated, time: .omitted)
  }

}

struct LibrarySaveRow: View {
  enum Style { case standard, featured, recent }
  let save: LibrarySave
  var style = Style.standard
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.dynamicTypeSize) private var typeSize

  private var featured: Bool { style != .standard }
  private var badge: LibrarySave.SocialSite? { style == .recent ? save.socialSite : nil }

  var body: some View {
    let layout = style == .recent && typeSize.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: ShelvrStyle.Space.related))
      : AnyLayout(HStackLayout(spacing: featured ? ShelvrStyle.Space.row : nil))
    layout {
      thumbnail
      VStack(alignment: .leading, spacing: featured ? 4 : nil) {
        Text(save.name(copy: copy)).lineLimit(typeSize.isAccessibilitySize ? nil : 2)
          .font(featured ? .headline : .body)
        let parts = featured ? metaParts : []
        if !parts.isEmpty {
          if typeSize.isAccessibilitySize {
            Text(parts.map(\.text).joined(separator: " · ")).font(.caption).foregroundStyle(palette.muted)
          } else {
            MetaLine(parts: parts)
          }
        } else {
          Text(subtitle).font(.caption).foregroundStyle(.secondary)
        }
      }
    }
  }

  @ViewBuilder private var thumbnail: some View {
    if featured || save.coverURL != nil {
      let side: CGFloat = featured ? 64 : 48
      palette.frame.frame(width: side, height: side)
        .overlay {
          RemoteImage(url: save.coverURL, pixels: 900) { phase in
            if let image = phase.image {
              image.resizable().scaledToFill()
            } else if style == .recent {
              recentPlaceholder
            } else if featured {
              ClayArtwork(icon: .pin, side: 40)
            }
          }
        }
        .clipShape(.rect(cornerRadius: ShelvrStyle.Radius.tile, style: .continuous))
        .accessibilityHidden(true)
        .overlay(alignment: .bottomTrailing) {
          if let badge {
            let side: CGFloat = 20
            let shape = RoundedRectangle(cornerRadius: side * 0.23, style: .continuous)
            FirstRunPicture(name: "source-" + badge.rawValue.lowercased(), ext: "png")
              .frame(width: side, height: side).clipShape(shape)
              .background { shape.inset(by: -2).fill(palette.background) }
              .offset(x: 2, y: 2)
              .accessibilityLabel(badge.rawValue)
          }
        }
    }
  }

  @ViewBuilder private var recentPlaceholder: some View {
    let places = (save.placePins ?? []).lazy.compactMap { MapPlace.saved(itemID: save.id, pin: $0) }
    if let image = places.compactMap({ PlacePhotos.shared.cached(.lookAround($0)) }).first {
      Image(uiImage: image).resizable().scaledToFill()
    } else if let icon = places.compactMap(\.emoji).first {
      Text(icon).font(.largeTitle).dynamicTypeSize(...DynamicTypeSize.large)
    } else {
      ClayArtwork(icon: .pin, side: 40)
    }
  }

  private var metaParts: [MetaLine.Part] {
    guard save.status == "ready", let city = save.cities?.first else { return [] }
    var parts = [MetaLine.Part(icon: .pin, text: city)]
    if let count = save.placePins?.count, count > 1 {
      parts.append(.init(text: copy("passport.placesCount", count: count)))
    }
    if badge == nil, let site = save.siteName, !site.isEmpty, site != save.name(copy: copy) {
      parts.append(.init(text: site))
    }
    return parts
  }

  private var subtitle: String {
    if save.status == "processing" { return copy("homePlaces.noPlaceReading") }
    if let city = save.cities?.first, save.status == "ready" { return city }
    return copy(save.noPlaceKey)
  }
}
