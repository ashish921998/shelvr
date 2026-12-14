import ShelvrKit
import SwiftUI

struct ExploreView: View {
  @Binding var savedLink: AppLink?
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
  @Environment(\.accessibilitySwitchControlEnabled) private var switchControl
  @State private var page: LibraryPage?
  @State private var pageCached = true
  @State private var failed = false
  @State private var attempt = 0
  @State private var unplacedID: String?
  @State private var onScreen = false
  @State private var cities: [LibraryCity] = []
  @State private var citiesFailed = false
  @State private var citiesAttempt = 0

  private var rows: [LibrarySave] { page?.page ?? [] }
  private var showReview: Bool { rows.contains(where: \.needsReview) || page?.isDone == false }

  private struct Shortcut: Identifiable {
    let path: String
    let title: String
    let icon: ClayIcon
    var id: String { path }
  }

  private let shortcuts = [
    Shortcut(path: "/cities", title: "homePlaces.cities", icon: .city),
    Shortcut(path: "/trips", title: "navigation.trips", icon: .trip),
    Shortcut(path: "/collections", title: "homePlaces.collections", icon: .save),
    Shortcut(path: "/passport", title: "passport.title", icon: .passport),
  ]

  private var firstPlan: FirstPlan? { backend.userID.flatMap { FirstPlan.kept(for: $0) } }

  var body: some View {
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 22) {
        NavigationLink(value: AppLink.librarySearch) {
          HStack(spacing: ShelvrStyle.Space.row) {
            Image(systemName: "magnifyingglass").font(.body.weight(.semibold)).foregroundStyle(palette.foreground)
              .accessibilityHidden(true)
            Text(copy("search.placeholder")).font(.body.weight(.medium)).foregroundStyle(palette.foreground)
          }
          .padding(.horizontal, ShelvrStyle.Space.screen).frame(maxWidth: .infinity, minHeight: ShelvrStyle.primaryHeight, alignment: .leading)
          .background(palette.frame, in: Capsule())
          .overlay { Capsule().strokeBorder(palette.stroke) }
          .shadow(color: palette.shadow.opacity(0.10), radius: 12, y: 4)
          .contentShape(Capsule())
        }
        .padding(.horizontal, ShelvrStyle.Space.screen)
        if let plan = firstPlan {
          DisclosureGroup(copy("firstPlan.open")) {
            FirstPlanCard(plan: plan, interactive: true).padding(.top, 12)
          }
          .font(.headline).padding(16).background(palette.surface, in: .rect(cornerRadius: 22))
          .padding(.horizontal, 20)
        }
        shortcutRow
        if showReview, let link = AppLink("/review-saves") { reviewRow(link) }
        if page != nil && !pageCached && rows.isEmpty, let link = AppLink("/how-to-share") {
          if SampleReel.all.isEmpty && firstPlan == nil {
            ContentUnavailableView {
              Label(copy("homePlaces.emptyTitle"), systemImage: "bookmark")
            } description: {
              Text(copy("homePlaces.emptyBody"))
            } actions: {
              NavigationLink(copy("addSheet.howToShare"), value: link).inkButton(palette)
            }
          } else {
            NavigationLink(copy("addSheet.howToShare"), value: link).inkButton(palette)
              .frame(maxWidth: .infinity)
          }
        }
        if !cities.isEmpty {
          section("homePlaces.cities", "/cities", "common.seeAll") {
            cityCarousel(Array(cities.prefix(12)))
          }
        }
        if (page == nil || (pageCached && rows.isEmpty)) && !failed {
          VStack(alignment: .leading, spacing: ShelvrStyle.Space.inset) { SkeletonSaveRows(count: 3, style: .recent) }
            .padding(.horizontal, ShelvrStyle.Space.screen)
        }
        let recents = rows.filter { !$0.needsReview }.prefix(12)
        if !rows.isEmpty {
          section("homePlaces.recents", "/saves", "homePlaces.allSaves") {
            if !recents.isEmpty { saveList(recents) }
          }
        }
        if page != nil && StarterCity.shows(saveCount: rows.count, cached: pageCached) { StarterReelsSection(saved: rows) }
        if failed || citiesFailed {
          Button(copy("common.retry")) {
            if failed { failed = false; attempt += 1 }
            if citiesFailed { citiesAttempt += 1 }
          }
            .padding(.horizontal, 20)
        }
      }
      .padding(.vertical, 12)
    }
    .overlay(alignment: .bottom) { unplacedToast.padding(.bottom, 12) }
    .foregroundStyle(palette.foreground)
    .background(palette.background.ignoresSafeArea())
    .buttonStyle(HomeChromePressStyle())
    .navigationTitle(copy("navigation.library"))
    .onChange(of: rows.map { Outcome(id: $0.id, status: $0.status, needsReview: $0.type == "link" && $0.needsReview) }) { previous, current in
      let reading = Set(previous.filter { $0.status == "processing" }.map(\.id))
      if let finished = current.first(where: { $0.needsReview && reading.contains($0.id) }) {
        unplacedID = finished.id
        if onScreen, savedLink == .item(finished.id) { savedLink = nil }
      }
    }
    .onChange(of: savedLink) { _, link in if link != nil { unplacedID = nil } }
    .onAppear { onScreen = true }
    .onDisappear { onScreen = false }
    .task(id: savedLink == nil && !voiceOver && !switchControl ? unplacedID : nil) {
      guard savedLink == nil, !voiceOver, !switchControl, unplacedID != nil else { return }
      try? await Task.sleep(for: .seconds(8))
      if !Task.isCancelled { unplacedID = nil }
    }
    .task(id: attempt) {
      do {
        for try await next in backend.fetchedLibraryPage(after: nil) {
          guard !Task.isCancelled else { return }
          failed = false
          page = next.value
          pageCached = next.cached
        }
      } catch { if !Task.isCancelled { failed = true } }
    }
    .task(id: citiesAttempt) {
      citiesFailed = false
      do {
        for try await next in backend.libraryCities() { cities = next }
      } catch { if !Task.isCancelled { citiesFailed = true } }
    }
  }

  private struct Outcome: Equatable {
    let id: String
    let status: String
    let needsReview: Bool
  }

  private var shortcutRow: some View {
    let columns = Array(repeating: GridItem(.flexible(), spacing: ShelvrStyle.Space.related),
      count: typeSize.isAccessibilitySize ? 2 : shortcuts.count)
    return LazyVGrid(columns: columns, spacing: ShelvrStyle.Space.inset) {
      ForEach(shortcuts) { shortcut in
        if let link = AppLink(shortcut.path) {
          NavigationLink(value: link) {
            VStack(spacing: 6) {
              ClayArtwork(icon: shortcut.icon, side: ShelvrStyle.tileSide)
              Text(copy(shortcut.title)).font(.footnote.weight(.semibold)).lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                .multilineTextAlignment(.center).minimumScaleFactor(0.85)
            }
            .frame(maxWidth: .infinity, minHeight: ShelvrStyle.hitTarget)
            .contentShape(Rectangle())
          }
        }
      }
    }
    .padding(.horizontal, ShelvrStyle.Space.screen)
  }

  private func reviewRow(_ link: AppLink) -> some View {
    NavigationLink(value: link) {
      HStack(spacing: ShelvrStyle.Space.row) {
        Image(systemName: "mappin.slash").foregroundStyle(palette.primaryText).accessibilityHidden(true)
        Text(copy("homePlaces.withoutPlace")).font(.subheadline.weight(.semibold))
        Spacer()
        Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(palette.muted)
          .accessibilityHidden(true)
      }
      .padding(.horizontal, ShelvrStyle.Space.inset).frame(minHeight: ShelvrStyle.hitTarget + 8)
      .pill(palette, radius: ShelvrStyle.Radius.option)
    }
    .padding(.horizontal, ShelvrStyle.Space.screen)
  }

  @ViewBuilder private var unplacedToast: some View {
    if savedLink == nil, let id = unplacedID, rows.contains(where: { $0.id == id && $0.needsReview }) {
      HStack {
        NavigationLink(value: AppLink.item(id, from: "home")) {
          Label(copy("homePlaces.toastNoPlace"), systemImage: "mappin.slash")
        }
        Spacer()
        Button { unplacedID = nil } label: {
          Image(systemName: "xmark").frame(width: ShelvrStyle.hitTarget, height: ShelvrStyle.hitTarget)
        }.accessibilityLabel(copy("common.dismiss"))
      }
      .padding(.leading, 12)
      .background(palette.surface, in: RoundedRectangle(cornerRadius: 12))
      .shadow(color: palette.shadow.opacity(0.16), radius: 10, y: 2)
      .padding(.horizontal, 20)
    }
  }

  private func section(_ title: String, _ path: String, _ label: String, @ViewBuilder content: () -> some View) -> some View {
    VStack(alignment: .leading, spacing: ShelvrStyle.Space.row) {
      HStack(alignment: .firstTextBaseline) {
        Text(copy(title)).displayFont(.title3).accessibilityAddTraits(.isHeader)
        Spacer()
        if let link = AppLink(path) {
          NavigationLink(value: link) {
            Text(copy(label)).font(.subheadline.weight(.semibold)).underline()
              .frame(minHeight: ShelvrStyle.hitTarget)
          }
        }
      }
      .padding(.horizontal, ShelvrStyle.Space.screen)
      content()
    }
  }

  private func saveList(_ saves: ArraySlice<LibrarySave>) -> some View {
    VStack(alignment: .leading, spacing: ShelvrStyle.Space.inset) {
      ForEach(saves) { save in
        let link = AppLink.item(save.id, from: "home")
        NavigationLink(value: link) {
          LibrarySaveRow(save: save, featured: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
      }
    }
    .padding(.horizontal, ShelvrStyle.Space.screen)
  }

  private func cityCarousel(_ cities: [LibraryCity]) -> some View {
    ScrollView(.horizontal, showsIndicators: false) {
      LazyHStack(alignment: .top, spacing: ShelvrStyle.Space.row) {
        ForEach(cities) { city in cityCard(city) }
      }
      .scrollTargetLayout()
    }
    .contentMargins(.horizontal, ShelvrStyle.Space.screen, for: .scrollContent)
    .scrollTargetBehavior(.viewAligned)
  }

  private func cityCard(_ city: LibraryCity) -> some View {
    NavigationLink(value: AppLink.city(city.city)) {
      VStack(alignment: .leading, spacing: ShelvrStyle.Space.related) {
        palette.frame.aspectRatio(1, contentMode: .fit)
          .overlay { LibraryCityPhoto(city: city) }
          .overlay { if LibraryCityPhoto.candidates(for: city).isEmpty { ClayArtwork(icon: .city, side: 64) } }
          .clipShape(.rect(cornerRadius: ShelvrStyle.Radius.card, style: .continuous))
          .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 2) {
          Text(city.city).font(.headline).lineLimit(typeSize.isAccessibilitySize ? nil : 1)
          if let count = city.placeCount {
            Text(copy("passport.placesCount", count: count)).font(.subheadline).foregroundStyle(palette.muted)
              .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
      }
      .containerRelativeFrame(.horizontal) { width, _ in
        typeSize.isAccessibilitySize ? width * 0.8 : Self.cityCardSide
      }
    }
  }

  private static let cityCardSide: CGFloat = 160
}
