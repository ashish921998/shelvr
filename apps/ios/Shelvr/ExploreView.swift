import ShelvrKit
import SwiftUI

struct ExploreView: View {
  @Binding var savedLink: AppLink?
  var bannerHeld = false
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
    Shortcut(path: "/trips", title: "navigation.trips", icon: .trip),
    Shortcut(path: "/collections", title: "homePlaces.collections", icon: .save),
    Shortcut(path: "/passport", title: "passport.title", icon: .passport),
  ]

  private var firstPlan: FirstPlan? { backend.userID.flatMap { FirstPlan.kept(for: $0) } }

  var body: some View {
    ScrollView {
      LazyVStack(alignment: .leading, spacing: ShelvrStyle.Space.inset) {
        shortcutRow
        if !cities.isEmpty {
          section("homePlaces.cities", "/cities", "common.seeAll") { cityCarousel }
        }
        if failed || citiesFailed { retryButton }
        if !rows.isEmpty {
          section("homePlaces.recents", "/saves", "homePlaces.allSaves") { saveList }
        } else if page != nil && !pageCached {
          sharingHelp
        } else if !failed {
          VStack(alignment: .leading, spacing: ShelvrStyle.Space.inset) { SkeletonSaveRows(count: 3, style: .recent) }
            .padding(.horizontal, ShelvrStyle.Space.screen)
        }
        if showReview, let link = AppLink("/review-saves") { reviewRow(link) }
        if let plan = firstPlan {
          DisclosureGroup(copy("firstPlan.open")) {
            FirstPlanCard(plan: plan, interactive: true).padding(.top, ShelvrStyle.Space.row)
          }
          .font(.headline).padding(ShelvrStyle.Space.inset).pill(palette, radius: ShelvrStyle.Radius.option)
          .padding(.horizontal, ShelvrStyle.Space.screen)
        }
        if page != nil && StarterCity.shows(saveCount: rows.count, cached: pageCached) { StarterReelsSection(saved: rows) }
      }
      .padding(.top, ShelvrStyle.Space.tight)
      .padding(.bottom, ShelvrStyle.Space.screen)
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
    .task(id: bannerFree && !voiceOver && !switchControl ? unplacedID : nil) {
      guard bannerFree, !voiceOver, !switchControl, unplacedID != nil else { return }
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
    ViewThatFits(in: .horizontal) {
      HStack(spacing: ShelvrStyle.Space.related) { shortcutButtons(inline: true) }
      VStack(spacing: ShelvrStyle.Space.related) { shortcutButtons(inline: false) }
    }
    .padding(.horizontal, ShelvrStyle.Space.screen)
  }

  private func shortcutButtons(inline: Bool) -> some View {
    ForEach(shortcuts) { shortcut in
      if let link = AppLink(shortcut.path) {
        NavigationLink(value: link) {
          HStack(spacing: ShelvrStyle.Space.tight) {
            ClayArtwork(icon: shortcut.icon, side: 32)
            Text(copy(shortcut.title)).font(.footnote.weight(.semibold))
              .fixedSize(horizontal: inline, vertical: true)
          }
          .padding(.horizontal, ShelvrStyle.Space.related)
          .frame(maxWidth: .infinity, minHeight: ShelvrStyle.hitTarget)
          .background(palette.surface, in: Capsule())
          .overlay { Capsule().strokeBorder(palette.border) }
          .contentShape(Capsule())
        }
      }
    }
  }

  private var retryButton: some View {
    Button(copy("common.retry")) {
      if failed { failed = false; attempt += 1 }
      if citiesFailed { citiesAttempt += 1 }
    }
    .frame(minHeight: ShelvrStyle.hitTarget)
    .padding(.horizontal, ShelvrStyle.Space.screen)
  }

  @ViewBuilder private var sharingHelp: some View {
    if let link = AppLink("/how-to-share") {
      if SampleReel.all.isEmpty && firstPlan == nil {
        ContentUnavailableView {
          Label(copy("homePlaces.emptyTitle"), systemImage: "bookmark")
        } description: {
          Text(copy("homePlaces.emptyBody"))
        } actions: {
          NavigationLink(copy("addSheet.howToShare"), value: link).buttonStyle(ShelvrPrimaryStyle(compact: true, fills: false))
        }
      } else {
        NavigationLink(value: link) {
          HStack(spacing: ShelvrStyle.Space.row) {
            Image(systemName: "square.and.arrow.up").font(.title3.weight(.medium))
              .foregroundStyle(palette.primaryText).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
              Text(copy("howToShare.title")).font(.headline)
              Text(copy("homePlaces.emptyBody")).font(.subheadline).foregroundStyle(palette.muted)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(palette.muted)
              .accessibilityHidden(true)
          }
          .padding(ShelvrStyle.Space.inset)
          .pill(palette, radius: ShelvrStyle.Radius.option)
        }
        .accessibilityLabel(copy("howToShare.title"))
        .accessibilityHint(copy("homePlaces.emptyBody"))
        .padding(.horizontal, ShelvrStyle.Space.screen)
      }
    }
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

  private var bannerFree: Bool { savedLink == nil && !bannerHeld }

  @ViewBuilder private var unplacedToast: some View {
    if bannerFree, let id = unplacedID, rows.contains(where: { $0.id == id && $0.needsReview }) {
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
      .background(palette.surface, in: RoundedRectangle(cornerRadius: ShelvrStyle.Radius.tile))
      .shadow(color: palette.shadow.opacity(0.16), radius: 10, y: 2)
      .padding(.horizontal, 20)
    }
  }

  private func section(_ title: String, _ path: String, _ label: String, @ViewBuilder content: () -> some View) -> some View {
    let layout = typeSize.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0))
      : AnyLayout(HStackLayout(spacing: ShelvrStyle.Space.related))
    return VStack(alignment: .leading, spacing: ShelvrStyle.Space.tight) {
      layout {
        Text(copy(title)).displayFont(.title3).accessibilityAddTraits(.isHeader)
        if !typeSize.isAccessibilitySize { Spacer(minLength: 0) }
        if let link = AppLink(path) {
          NavigationLink(value: link) {
            HStack(spacing: ShelvrStyle.Space.tight) {
              Text(copy(label)).font(.subheadline.weight(.semibold))
              Image(systemName: "chevron.forward").font(.caption.bold()).accessibilityHidden(true)
            }
            .foregroundStyle(palette.primaryText)
            .frame(minHeight: ShelvrStyle.hitTarget)
            .contentShape(Rectangle())
          }
          .accessibilityLabel(label == "common.seeAll" ? copy(label) + ", " + copy(title) : copy(label))
        }
      }
      .padding(.horizontal, ShelvrStyle.Space.screen)
      content()
    }
  }

  private var saveList: some View {
    VStack(alignment: .leading, spacing: ShelvrStyle.Space.inset) {
      ForEach(rows.prefix(5)) { save in
        let link = AppLink.item(save.id, from: "home")
        NavigationLink(value: link) {
          LibrarySaveRow(save: save, style: .recent)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
      }
    }
    .padding(.horizontal, ShelvrStyle.Space.screen)
  }

  private var cityCarousel: some View {
    let count = cities.count
    let large = typeSize.isAccessibilitySize
    return ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: ShelvrStyle.Space.row) {
        ForEach(cities.prefix(12)) { city in
          cityCard(city)
            .containerRelativeFrame(.horizontal) { length, _ in
              if count == 1 { return length }
              if large { return length * 0.9 }
              if count == 2 { return (length - ShelvrStyle.Space.row) / 2 }
              return min(200, length * 0.46)
            }
        }
      }
      .scrollTargetLayout()
    }
    .contentMargins(.horizontal, ShelvrStyle.Space.screen, for: .scrollContent)
    .scrollTargetBehavior(.viewAligned)
  }

  private func cityCard(_ city: LibraryCity) -> some View {
    let shape = RoundedRectangle(cornerRadius: ShelvrStyle.Radius.card, style: .continuous)
    return NavigationLink(value: AppLink.city(city.city)) {
      VStack(alignment: .leading, spacing: 2) {
        Text(city.city).displayFont(.title3)
        if let count = city.placeCount {
          HStack(spacing: ShelvrStyle.Space.tight) {
            PlacePinGlyph(width: 9)
            Text(copy("passport.placesCount", count: count)).font(.footnote.weight(.semibold))
          }
        }
      }
      .multilineTextAlignment(.leading)
      .fixedSize(horizontal: false, vertical: true)
      .foregroundStyle(palette.onPhoto)
      .padding(ShelvrStyle.Space.row)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background {
        LinearGradient(colors: [.clear, .black.opacity(0.58), .black.opacity(0.82)], startPoint: .top, endPoint: .bottom)
          .padding(.top, -ShelvrStyle.tileSide)
      }
      .frame(minHeight: 154, maxHeight: .infinity, alignment: .bottomLeading)
      .background {
        palette.frame
          .overlay(alignment: .top) { ClayArtwork(icon: .city, side: 64).padding(.top, ShelvrStyle.Space.inset) }
          .overlay { LibraryCityPhoto(city: city, sceneryOnly: true) }
          .accessibilityHidden(true)
      }
      .clipShape(shape)
      .contentShape(shape)
      .accessibilityElement(children: .combine)
    }
    .buttonStyle(HomeBarPressStyle())
    .accessibilityIdentifier("city-" + city.city)
  }
}
