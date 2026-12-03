import ShelvrKit
import SwiftUI

struct LibraryView: View {
  enum Screen { case home, saves, review }
  let screen: Screen

  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.colorScheme) private var scheme
  @AppStorage("swift.appearance") private var appearance = "system"
  @State private var pages: [LibraryPage] = []
  @State private var requested = 1
  @State private var failures: Set<Int> = []
  @State private var attempt = 0
  @State private var unplacedID: String?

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

  private var palette: HomeChromePalette { HomeChromePalette(scheme, appearance: appearance) }

  var body: some View {
    Group {
      if screen == .home { libraryHome }
      else {
        List { libraryRows }
          .scrollContentBackground(.hidden)
          .background(palette.background.ignoresSafeArea())
      }
    }
    .onChange(of: rows.map { Outcome(id: $0.id, status: $0.status, needsReview: $0.type == "link" && $0.needsReview) }) { previous, current in
      guard screen == .home else { return }
      let reading = Set(previous.filter { $0.status == "processing" }.map(\.id))
      if let finished = current.first(where: { $0.needsReview && reading.contains($0.id) }) {
        unplacedID = finished.id
      }
    }
    .task(id: unplacedID) {
      guard unplacedID != nil else { return }
      try? await Task.sleep(for: .seconds(8))
      if !Task.isCancelled { unplacedID = nil }
    }
    .background {
      ZStack {
        ForEach(Array(subscriptions.enumerated()), id: \.offset) { index, cursor in
          Color.clear.task(id: Load(cursor: cursor, attempt: attempt)) {
            await load(index, cursor)
          }
        }
      }
    }
    .navigationTitle(copy(screen == .home ? "navigation.library" : screen == .saves ? "homePlaces.allSaves" : "homePlaces.reviewTitle"))
  }

  private var libraryHome: some View {
    ExploreView(rows: rows, loading: pages.isEmpty && failures.isEmpty, loaded: !pages.isEmpty,
      showReview: rows.contains(where: \.needsReview) || pages.last?.isDone == false,
      failed: !failures.isEmpty, palette: palette, unplacedID: $unplacedID) { failures.removeAll(); attempt += 1 }
  }

  @ViewBuilder private var libraryRows: some View {
    if pages.isEmpty && failures.isEmpty { SkeletonSaveRows() }
    if !pages.isEmpty {
      let visible = screen == .review ? rows.filter(\.needsReview) : rows
      if screen == .review && visible.isEmpty && pages.last?.isDone == true {
        ContentUnavailableView(copy("digest.emptyTitle"), systemImage: "checkmark.circle")
      } else if rows.isEmpty && screen != .review {
        ContentUnavailableView(copy("homePlaces.emptyTitle"), systemImage: "bookmark",
          description: Text(copy("homePlaces.emptyBody")))
      }
      ForEach(LibrarySave.days(visible), id: \.0) { day, saves in
        Section(dayTitle(day)) {
          ForEach(saves) { save in
            if let link = AppLink("/item/" + save.id + "?from=home") {
              NavigationLink(value: link) { LibrarySaveRow(save: save) }
                .listRowBackground(palette.frame)
            }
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

  private struct Outcome: Equatable {
    let id: String
    let status: String
    let needsReview: Bool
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
  let save: LibrarySave
  var featured = false
  @Environment(\.copy) private var copy
  var body: some View {
    HStack(spacing: featured ? 12 : nil) {
      if let source = save.imageUrl ?? save.heroImageUrl, let url = URL(string: source) {
        AsyncImage(url: url) { image in image.resizable().scaledToFill() } placeholder: { Color.secondary.opacity(0.1) }
          .frame(width: featured ? 56 : 48, height: featured ? 56 : 48)
          .clipShape(.rect(cornerRadius: 14, style: .continuous))
          .accessibilityHidden(true)
      } else if featured {
        Image(systemName: "bookmark").font(.title3).foregroundStyle(Color(.muted))
          .frame(width: 56, height: 56).background(Color(.background), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
          .accessibilityHidden(true)
      }
      VStack(alignment: .leading, spacing: featured ? 4 : nil) {
        Text(save.name(copy: copy)).lineLimit(2)
          .font(featured ? .body.bold() : .body)
        if featured, !metaParts.isEmpty {
          MetaLine(parts: metaParts)
        } else {
          Text(subtitle).font(.caption).foregroundStyle(.secondary)
        }
      }
    }
  }

  private var metaParts: [MetaLine.Part] {
    guard save.status == "ready", let city = save.cities?.first else { return [] }
    let places = save.placePins ?? []
    return [MetaLine.Part(symbol: "mappin", text: city)]
      + (places.count < 2 ? [] : [MetaLine.Part(text: copy("passport.placesCount", count: places.count))])
      + (save.siteName.flatMap { $0.isEmpty || $0 == save.name(copy: copy) ? nil : [MetaLine.Part(text: $0)] } ?? [])
  }

  private var subtitle: String {
    if save.status == "processing" { return copy("homePlaces.noPlaceReading") }
    if let city = save.cities?.first, save.status == "ready" { return city }
    return copy(save.status == "failed" || save.enrichment == "partial" ? "homePlaces.reviewFailed" : "homePlaces.noPlaceNone")
  }
}
