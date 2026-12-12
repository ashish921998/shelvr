import ShelvrKit
import SwiftUI

struct ExploreView: View {
  @Binding var savedLink: AppLink?
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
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

  private struct Chip: Identifiable {
    let path: String
    let title: String
    let symbol: String
    var id: String { path }
  }

  private var chipRows: [[Chip]] {
    let first = [
      Chip(path: "/trips", title: "navigation.trips", symbol: "airplane"),
      Chip(path: "/collections", title: "homePlaces.collections", symbol: "person.2.fill"),
      Chip(path: "/passport", title: "passport.title", symbol: "book.closed.fill"),
    ]
    let second = [
      Chip(path: "/cities", title: "homePlaces.cities", symbol: "building.2.fill"),
      Chip(path: "/saves", title: "homePlaces.allSaves", symbol: "bookmark.fill"),
    ] + (showReview ? [Chip(path: "/review-saves", title: "homePlaces.withoutPlace", symbol: "mappin.slash")] : [])
    return [first, second]
  }

  private var firstPlan: FirstPlan? { backend.userID.flatMap { FirstPlan.kept(for: $0) } }

  var body: some View {
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 22) {
        NavigationLink(value: AppLink.librarySearch) {
          Label(copy("search.placeholder"), systemImage: "magnifyingglass")
            .font(.body).foregroundStyle(palette.muted)
            .padding(.horizontal, 16).frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
            .background(palette.frame, in: Capsule())
            .contentShape(Capsule())
        }
        .padding(.horizontal, 20)
        if let plan = firstPlan {
          DisclosureGroup(copy("firstPlan.open")) {
            FirstPlanCard(plan: plan, interactive: true).padding(.top, 12)
          }
          .font(.headline).padding(16).background(palette.surface, in: .rect(cornerRadius: 22))
          .padding(.horizontal, 20)
        }
        chips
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
        if (page == nil || (pageCached && rows.isEmpty)) && !failed { SkeletonSaveRows(count: 3, style: .card(radius: 28)).padding(.horizontal, 20) }
        let recents = rows.filter { !$0.needsReview }.prefix(12)
        if !recents.isEmpty { saveList(recents) }
        if page != nil && StarterCity.shows(saveCount: rows.count, cached: pageCached) { StarterReelsSection(saved: rows) }
        if !cities.isEmpty {
          section("homePlaces.cities", "/cities", "homePlaces.cities") {
            carousel(Array(cities.prefix(12))) { city in cityRow(city) }
          }
        }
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

  private var chips: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      VStack(alignment: .leading, spacing: 10) {
        ForEach(chipRows.indices, id: \.self) { index in
          HStack(spacing: 10) {
            ForEach(chipRows[index]) { chip in
              if let link = AppLink(chip.path) {
                NavigationLink(value: link) {
                  HStack(spacing: 8) {
                    Image(systemName: chip.symbol).accessibilityHidden(true)
                    Text(copy(chip.title)).font(.subheadline.weight(.semibold)).lineLimit(1)
                  }
                  .padding(.horizontal, 16).frame(minHeight: 44)
                  .background(palette.frame, in: Capsule())
                  .overlay { Capsule().strokeBorder(palette.stroke) }
                }
              }
            }
          }
        }
      }
      .padding(.horizontal, 20)
    }
    .mask {
      HStack(spacing: 0) {
        LinearGradient(colors: [.clear, .black], startPoint: .leading, endPoint: .trailing).frame(width: 20)
        Color.black
        LinearGradient(colors: [.black, .clear], startPoint: .leading, endPoint: .trailing).frame(width: 20)
      }
    }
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
    VStack(alignment: .leading, spacing: 12) {
      HStack {
        Text(copy(title)).displayFont(.title3).accessibilityAddTraits(.isHeader)
        Spacer()
        if let link = AppLink(path) {
          NavigationLink(value: link) {
            Image(systemName: "arrow.right").font(.footnote.weight(.bold))
              .frame(width: ShelvrStyle.hitTarget, height: ShelvrStyle.hitTarget).background(palette.frame, in: Circle())
          }.accessibilityLabel(copy(label))
        }
      }
      .padding(.horizontal, 20)
      content()
    }
  }

  private func saveList(_ saves: ArraySlice<LibrarySave>) -> some View {
    VStack(spacing: 10) {
      ForEach(saves) { save in
        let link = AppLink.item(save.id, from: "home")
        NavigationLink(value: link) {
          SaveCard(save: save)
        }
      }
    }
    .padding(.horizontal, 20)
  }

  private func carousel<Item: Identifiable>(_ items: [Item], @ViewBuilder row: @escaping (Item) -> some View) -> some View {
    let columns = stride(from: 0, to: items.count, by: 3).map { Array(items[$0..<min($0 + 3, items.count)]) }
    return ScrollView(.horizontal, showsIndicators: false) {
      LazyHStack(alignment: .top, spacing: 10) {
        ForEach(columns.indices, id: \.self) { index in
          VStack(spacing: 10) {
            ForEach(columns[index]) { row($0) }
          }
          .containerRelativeFrame(.horizontal) { width, _ in columns.count > 1 ? width - 60 : width }
        }
      }
      .scrollTargetLayout()
    }
    .contentMargins(.horizontal, 20, for: .scrollContent)
    .scrollTargetBehavior(.viewAligned)
  }

  @ViewBuilder private func cityRow(_ city: LibraryCity) -> some View {
    let link = AppLink.city(city.city)
    NavigationLink(value: link) {
      HStack(spacing: 12) {
        Color.secondary.opacity(0.12)
          .frame(width: 56, height: 56)
          .overlay { LibraryCityPhoto(city: city) }
          .clipShape(.rect(cornerRadius: 14, style: .continuous))
          .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 4) {
          Text(city.city).font(.body.bold()).lineLimit(2)
          if let count = city.placeCount {
            MetaLine(parts: [MetaLine.Part(icon: .pin, text: copy("passport.placesCount", count: count))])
          }
        }
      }
      .padding(10).frame(maxWidth: .infinity, alignment: .leading).pill(palette, radius: 28)
    }
  }
}
