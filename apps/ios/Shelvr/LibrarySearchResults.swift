import ShelvrKit
import SwiftUI

struct LibrarySearchResults: View {
  let query: String
  let state: LibrarySearchState
  let palette: HomeChromePalette
  var city: String?
  let retry: () -> Void
  @Environment(\.copy) private var copy
  var body: some View {
    Group {
      switch state.display(for: query) {
      case .failure:
        Text(copy("errors.searchTitle"))
        Button(copy("common.retry"), action: retry)
      case let .items(items):
        let shown = items.filter { city == nil || $0.cities?.contains(city ?? "") == true }
        if shown.isEmpty {
          if let city { Text(copy("search.noResultsInCity", ["city": city, "query": query])) }
          else { Text(copy("search.noResults", ["query": query])) }
        }
        if items.count >= 50 { Text(copy("search.resultLimit")).font(.caption) }
        ForEach(shown) { LibrarySavePill(save: $0, palette: palette) }
      case .loading: ProgressView(copy("common.loading"))
      }
    }
  }
}

struct LibrarySavePill: View {
  let save: LibrarySave
  let palette: HomeChromePalette

  var body: some View {
    if let destination = AppLink("/item/" + save.id + "?from=home") {
      NavigationLink(value: destination) {
        VStack(alignment: .leading, spacing: 4) {
          LibrarySaveRow(save: save, featured: true)
          let names = save.placePins?.map(\.name) ?? []
          let places = names.isEmpty ? save.places ?? [] : names
          if !places.isEmpty { Text(places.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary).lineLimit(2) }
        }
        .padding(10)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .pill(palette, radius: 28)
        .contentShape(Rectangle())
      }
    }
  }
}
