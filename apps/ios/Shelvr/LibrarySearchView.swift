import ShelvrKit
import SwiftUI

struct LibrarySearchView: View {
  struct SearchSeed: Equatable {
    let id = UUID()
    let term: String
  }

  @Binding var seed: SearchSeed?
  @Binding var history: RecentSearches

  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @State private var search = ""
  @State private var state = LibrarySearchState.loading
  @State private var cityPages = CitySearchPages()
  @State private var activeSearch: Request?
  @State private var attempt = 0
  @State private var recents: [LibrarySave] = []
  @State private var city: String?
  @State private var libraryCities: [String] = []
  @State private var citySaves: (city: String, saves: [LibrarySave])?
  @State private var recentsFailed = false
  @State private var citiesFailed = false
  @State private var cityFailed = false
  @State private var browseAttempt = 0
  @FocusState private var focused: Bool
  @State private var focusedOnce = false
  private struct Request: Equatable { let query: String; let city: String?; let attempt: Int; let session: UUID }
  private struct BrowseRequest: Equatable { let city: String?; let attempt: Int }
  private var query: String { search.trimmingCharacters(in: .whitespacesAndNewlines) }

  private var request: Request {
    Request(query: query, city: city, attempt: attempt, session: backend.sessionGeneration)
  }

  private var chipSource: [LibrarySave] {
    if case let .items(items) = state.display(for: query, city: city), !query.isEmpty { return items }
    return query.isEmpty ? recents : []
  }

  private var cityChips: [String] {
    var seen = Set<String>()
    let selected = city.map { PassportSection.cityKey($0) }
    let found = chipSource.flatMap { $0.cities ?? [] }.map { PassportSection.cityKey($0) == selected ? city ?? $0 : $0 }
    return (found + [city].compactMap { $0 } + libraryCities).filter { seen.insert(PassportSection.cityKey($0)).inserted }
  }

  private var browsed: [LibrarySave] {
    if let city, let citySaves, citySaves.city == city { return citySaves.saves }
    return LibrarySave.inCity(recents.filter { !$0.needsReview }, city)
  }

  var body: some View {
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 10) {
        if !cityChips.isEmpty { chips }
        if query.isEmpty {
          if city == nil {
            ForEach(history.terms, id: \.self) { term in
              HStack {
                Button { history.record(term); search = term; focused = false } label: {
                  Label(term, systemImage: "clock.arrow.circlepath")
                    .lineLimit(1).frame(maxWidth: .infinity, minHeight: ShelvrStyle.hitTarget, alignment: .leading)
                    .contentShape(Rectangle())
                }
                Button { history.remove(term) } label: {
                  Image(systemName: "xmark").foregroundStyle(palette.muted).frame(width: ShelvrStyle.hitTarget, height: ShelvrStyle.hitTarget).contentShape(Rectangle())
                }.accessibilityLabel(copy("search.clear") + " " + term)
              }
            }
          }
          if recentsFailed || citiesFailed || cityFailed {
            Button(copy("common.retry")) { browseAttempt += 1 }.frame(minHeight: ShelvrStyle.hitTarget)
          }
          ForEach(browsed) {
            LibrarySavePill(save: $0)
          }
        } else {
          LibrarySearchResults(query: query, state: state, city: city) {
            state = .loading
            attempt += 1
          }
        }
      }
      .padding(.horizontal, 20).padding(.vertical, 12)
    }
    .safeAreaInset(edge: .top, spacing: 0) {
      searchBox.padding(.horizontal, 20).padding(.vertical, 8).background(palette.background)
    }
    .foregroundStyle(palette.foreground)
    .background(palette.background.ignoresSafeArea())
    .scrollDismissesKeyboard(.interactively)
    .buttonStyle(HomeChromePressStyle())
    .sensoryFeedback(.selection, trigger: city) { _, new in new != nil }
    .onAppear {
      if !focusedOnce { focused = true; focusedOnce = true }
    }
    .onDisappear { focused = false }
    .onChange(of: seed, initial: true) { _, next in
      if let next, seed == next {
        search = next.term
        city = nil
        seed = nil
      }
    }
    .task(id: browseAttempt) {
      citiesFailed = false
      do {
        for try await cities in backend.libraryCities() { libraryCities = cities.map(\.city) }
      } catch { if !Task.isCancelled { citiesFailed = true } }
    }
    .task(id: browseAttempt) {
      recentsFailed = false
      do {
        for try await page in backend.libraryPage(after: nil) { recents = page.page }
      } catch { if !Task.isCancelled { recentsFailed = true } }
    }
    .task(id: BrowseRequest(city: query.isEmpty ? city : nil, attempt: browseAttempt)) {
      cityFailed = false
      guard query.isEmpty, let city else { return }
      do {
        for try await saves in backend.citySaves(city) { citySaves = (city, saves) }
      } catch { if !Task.isCancelled { cityFailed = true } }
    }
    .background {
      if let activeSearch, activeSearch == request, let city = activeSearch.city {
        ZStack {
          ForEach(cityPages.cursors, id: \.self) { cursor in
            Color.clear.task { await watch(activeSearch, city: city, after: cursor) }
          }
        }
      }
    }
    .task(id: request) {
      activeSearch = nil
      cityPages = CitySearchPages()
      let next = request
      let term = next.query
      let scope = next.city
      guard !term.isEmpty else { state = .loading; return }
      do {
        try await Task.sleep(for: .milliseconds(250))
        if scope != nil {
          activeSearch = next
          return
        }
        for try await items in backend.searchLibrary(term) {
          guard !Task.isCancelled else { return }
          state = .items(term, LibrarySave.ranked(items, for: term))
        }
      } catch { if !Task.isCancelled { state = .failure(term, city: scope) } }
    }
  }

  private func watch(_ search: Request, city: String, after cursor: String?) async {
    do {
      for try await page in backend.searchLibrary(search.query, in: city, after: cursor) {
        guard !Task.isCancelled, activeSearch == search, request == search, cityPages.cursors.contains(cursor) else { return }
        try cityPages.receive(page, after: cursor)
        if let matches = cityPages.matches {
          state = .items(search.query, LibrarySave.ranked(matches, for: search.query), city: city)
        } else { state = .loading }
      }
    } catch {
      guard !Task.isCancelled, activeSearch == search, request == search, cityPages.cursors.contains(cursor) else { return }
      activeSearch = nil
      state = .failure(search.query, city: city)
    }
  }

  private var searchBox: some View {
    HStack(spacing: 8) {
      Image(systemName: "magnifyingglass").foregroundStyle(palette.muted).accessibilityHidden(true)
      TextField(copy("search.placeholder"), text: $search)
        .textInputAutocapitalization(.never).autocorrectionDisabled().submitLabel(.search)
        .focused($focused).onSubmit { history.record(query); focused = false }
        .font(.body)
      if !search.isEmpty {
        Button { search = ""; focused = true } label: {
          Image(systemName: "xmark").font(.footnote.weight(.bold)).foregroundStyle(palette.muted)
            .frame(width: ShelvrStyle.hitTarget, height: ShelvrStyle.hitTarget).contentShape(Rectangle())
        }.accessibilityLabel(copy("search.clear"))
      }
    }
    .padding(.leading, 16).padding(.trailing, 6).frame(minHeight: 52)
    .background(palette.frame, in: Capsule())
  }

  private var chips: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 8) {
        ForEach(cityChips, id: \.self) { name in
          Button { city = city == name ? nil : name } label: {
            Text(name).font(.subheadline.weight(.semibold)).lineLimit(1)
              .padding(.horizontal, 14).frame(minHeight: ShelvrStyle.hitTarget)
              .foregroundStyle(city == name ? palette.onInk : palette.foreground)
              .background(city == name ? palette.ink : palette.frame, in: Capsule())
          }
          .accessibilityAddTraits(city == name ? .isSelected : [])
        }
      }
    }
    .padding(.bottom, 4)
  }
}
