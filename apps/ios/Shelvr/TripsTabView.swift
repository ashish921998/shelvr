import ImageIO
import ShelvrKit
import SwiftUI

struct TripsTabView: View {
  @Environment(\.copy) private var copy
  @Environment(Backend.self) private var backend
  @Environment(\.palette) private var palette
  @State private var pages: [TripsPage] = []
  @State private var requested = 1
  @State private var pageFailures = Set<Int>()
  @State private var retry = 0
  @State private var removing: TripsPage.Trip?
  @State private var failed = false

  var body: some View {
    ScrollView {
      LazyVStack(spacing: ShelvrStyle.Space.inset) {
        let shown = rows.nextTripFirst()
        ForEach(shown) { trip in
          if let link = AppLink("/trip-plan/" + trip.id) {
            NavigationLink(value: link) { TripListCard(trip: trip, featured: trip.id == shown.first?.id) }
              .buttonStyle(HomeChromePressStyle())
              .contextMenu {
                Button(role: .destructive) { removing = trip } label: { Label(copy("tripPlanner.delete"), systemImage: "trash") }
              }
              .accessibilityAction(named: copy("tripPlanner.delete")) { removing = trip }
          }
        }
        if !pageFailures.isEmpty { Button(copy("common.retry")) { pageFailures.removeAll(); retry += 1 } }
        else if let last = pages.last {
          if !last.isDone {
            ProgressView().onAppear { requested = pages.count + 1 }.id(last.continueCursor)
          } else if rows.isEmpty {
            ContentUnavailableView {
              Label { Text(copy("tripPlanner.emptyTitle")) } icon: { Image(systemName: "airplane").accessibilityHidden(true) }
            } description: { Text(copy("tripPlanner.emptyBody")) }
          }
        } else { SkeletonSaveRows(count: 3, style: .trip) }
      }
      .padding(.horizontal, ShelvrStyle.Space.screen).padding(.vertical, ShelvrStyle.Space.related)
    }
    .background(palette.background.ignoresSafeArea())
    .safeAreaInset(edge: .bottom) {
      if let route = AppLink("/new-trip") {
        NavigationLink(value: route) { Label(copy("tripPlanner.planTrip"), systemImage: "plus") }
          .buttonStyle(ShelvrPrimaryStyle())
          .padding(.horizontal, ShelvrStyle.Space.screen).padding(.vertical, ShelvrStyle.Space.row)
          .background(palette.background.ignoresSafeArea(edges: .bottom))
          .overlay(alignment: .top) { Divider().overlay(palette.border) }
      }
    }
    .background {
      ZStack {
        ForEach(Array(cursors.enumerated()), id: \.offset) { index, cursor in
          Color.clear.task(id: Request(cursor: cursor, retry: retry)) { await load(index, cursor: cursor) }
        }
      }
    }
    .navigationTitle(copy("navigation.trips"))
    .confirmationDialog(copy("tripPlanner.deleteTitle"),
      isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
      titleVisibility: .visible, presenting: removing) { trip in
      Button(copy("tripPlanner.delete"), role: .destructive) {
        Task {
          do {
            try await backend.deleteTrip(trip.id)
            Analytics.capture("trip_plan_deleted")
          }
          catch { failed = true }
        }
      }
      Button(copy("common.cancel"), role: .cancel) {}
    } message: { _ in Text(copy("tripPlanner.deleteBody")) }
    .alert(copy("tripPlanner.deleteFailed"), isPresented: $failed) { Button(copy("common.close")) {} }
  }
  private struct Request: Hashable { let cursor: String?; let retry: Int }

  private var rows: [TripsPage.Trip] {
    var seen = Set<String>()
    return pages.flatMap { page in
      let next = page.newTrips(after: seen)
      seen.formUnion(next.map(\.id))
      return next
    }
  }

  private var cursors: [String?] {
    var list: [String?] = [nil]
    for page in pages.prefix(requested - 1) {
      guard !page.isDone, !list.contains(page.continueCursor) else { break }
      list.append(page.continueCursor)
    }
    return list
  }

  private func load(_ index: Int, cursor: String?) async {
    do {
      for try await page in backend.tripsPage(after: cursor) {
        guard !Task.isCancelled, cursors.indices.contains(index), cursors[index] == cursor else { return }
        if index == pages.count { pages.append(page) }
        else {
          if page.isDone || pages[index].continueCursor != page.continueCursor {
            pages.removeSubrange((index + 1)..<pages.count)
            pageFailures = pageFailures.filter { $0 <= index }
          }
          pages[index] = page
        }
      }
    } catch {
      if !Task.isCancelled, cursors.indices.contains(index), cursors[index] == cursor { pageFailures.insert(index) }
    }
  }
}

struct TripCover: View {
  let base64: String
  var side: CGFloat? = 64
  @State private var image: UIImage?

  var body: some View {
    Group {
      if let image { Image(uiImage: image).resizable().scaledToFill() }
      else { Color.secondary.opacity(0.12) }
    }
    .frame(width: side, height: side)
    .clipShape(RoundedRectangle(cornerRadius: side == nil ? 0 : ShelvrStyle.Radius.tile, style: .continuous))
    .task(id: base64) {
      guard let data = Data(base64Encoded: base64),
        let source = CGImageSourceCreateWithData(data as CFData, nil),
        let thumbnail = CGImageSourceCreateThumbnailAtIndex(source, 0, [
          kCGImageSourceCreateThumbnailFromImageAlways: true,
          kCGImageSourceCreateThumbnailWithTransform: true,
          kCGImageSourceThumbnailMaxPixelSize: side.map { $0 * 3 } ?? 1_200
        ] as CFDictionary) else { image = nil; return }
      image = UIImage(cgImage: thumbnail)
    }
  }
}

private struct TripListCard: View {
  let trip: TripsPage.Trip
  let featured: Bool
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: ShelvrStyle.Radius.card, style: .continuous)
    Group { if featured { hero } else { row } }
      .clipShape(shape)
      .overlay { shape.strokeBorder(palette.border) }
      .contentShape(shape)
      .accessibilityElement(children: .ignore)
      .accessibilityLabel([name, dates, lengthText].joined(separator: ", "))
  }

  private var hero: some View {
    VStack(alignment: .leading, spacing: ShelvrStyle.Space.row) {
      when.font(.subheadline.weight(.semibold)).foregroundStyle(palette.onHoney)
        .padding(.horizontal, ShelvrStyle.Space.row).padding(.vertical, ShelvrStyle.Space.related)
        .background(palette.honey.opacity(0.9), in: Capsule())
      Spacer(minLength: ShelvrStyle.Space.focus)
      HStack(alignment: .bottom, spacing: ShelvrStyle.Space.row) {
        VStack(alignment: .leading, spacing: ShelvrStyle.Space.tight) {
          Text(name).displayFont(.title).lineLimit(3)
          Text(lengthText).font(.subheadline.weight(.semibold))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        chevron
      }
      .foregroundStyle(palette.onPhoto).shadow(color: .black.opacity(0.45), radius: 2, y: 1)
    }
    .padding(ShelvrStyle.Space.inset)
    .frame(maxWidth: .infinity, minHeight: 230, alignment: .leading)
    .background {
      photo.overlay { LinearGradient(colors: [.clear, .clear, .black.opacity(0.75)], startPoint: .top, endPoint: .bottom) }
    }
  }

  private var row: some View {
    HStack(spacing: ShelvrStyle.Space.row) {
      if !typeSize.isAccessibilitySize {
        photo.frame(width: 96, height: 96)
          .clipShape(.rect(cornerRadius: ShelvrStyle.Radius.tile, style: .continuous))
      }
      VStack(alignment: .leading, spacing: ShelvrStyle.Space.tight) {
        when.font(.subheadline.weight(.semibold)).foregroundStyle(palette.primaryText)
        Text(name).displayFont(.title3).foregroundStyle(palette.foreground).lineLimit(2)
        Text(lengthText).font(.subheadline).foregroundStyle(palette.muted)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      chevron.foregroundStyle(palette.muted)
    }
    .padding(ShelvrStyle.Space.row)
    .background(palette.surface)
  }

  private var photo: some View {
    palette.frame
      .overlay {
        if let cover = trip.cover { TripCover(base64: cover, side: nil) }
        else { LibraryCityPhoto(city: LibraryCity(named: trip.city), sceneryOnly: true) }
      }
      .overlay {
        if trip.cover == nil, LibraryCityPhoto.candidates(for: LibraryCity(named: trip.city), sceneryOnly: true).isEmpty {
          ClayArtwork(icon: .trip, side: 64)
        }
      }
      .clipped()
      .accessibilityHidden(true)
  }

  private var name: String { trip.name ?? copy("tripPlanner.tripTitle", ["city": trip.city]) }
  private var dates: String { trip.days?.compactText(locale: copy.locale) ?? copy("tripPlanner.noDates") }
  private var lengthText: String {
    ((name.localizedCaseInsensitiveContains(trip.city) ? [] : [trip.city]) + [copy("trip.dayCount", count: trip.dayCount)]
      + (trip.stopCount > 0 ? [copy("trip.stopCount", count: trip.stopCount)] : []))
      .joined(separator: " · ")
  }

  private var when: some View { Label(dates, systemImage: trip.days == nil ? "calendar.badge.clock" : "calendar") }

  private var chevron: some View {
    Image(systemName: "chevron.right").font(.subheadline.weight(.semibold)).accessibilityHidden(true)
  }
}
