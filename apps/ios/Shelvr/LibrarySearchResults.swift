import ShelvrKit
import SwiftUI

struct LibrarySearchResults: View {
  let query: String
  let state: LibrarySearchState
  var city: String?
  let retry: () -> Void
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  var body: some View {
    Group {
      switch state.display(for: query) {
      case .failure:
        Text(copy("errors.searchTitle"))
        Button(copy("common.retry"), action: retry)
      case let .items(items):
        let shown = LibrarySave.inCity(items, city)
        if shown.isEmpty {
          if let city { Text(copy("search.noResultsInCity", ["city": city, "query": query])) }
          else { Text(copy("search.noResults", ["query": query])) }
        }
        if items.count >= 50 { Text(copy("search.resultLimit")).font(.caption) }
        ForEach(shown) { LibrarySavePill(save: $0) }
      case .loading:
        if backend.isOffline { Text(copy("errors.connection")) } else { ProgressView(copy("common.loading")) }
      }
    }
  }
}

struct LibrarySavePill: View {
  let save: LibrarySave

  var body: some View {
    NavigationLink(value: AppLink.item(save.id, from: "home")) {
      let names = save.placePins?.map(\.name) ?? []
      SaveCard(save: save, footnote: (names.isEmpty ? save.places ?? [] : names).joined(separator: " · "))
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }
  }
}
