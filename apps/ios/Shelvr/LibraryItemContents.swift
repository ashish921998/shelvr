import ShelvrKit
import SwiftUI

struct LibraryItemContents: View {
  let save: LibrarySave
  @Environment(\.copy) private var copy

  var body: some View {
    ForEach(Array(((save.media ?? []) + (save.articleMedia ?? [])).enumerated()), id: \.offset) { _, media in
      if media.imageUrl != save.coverSource, let url = URL(string: media.imageUrl) {
        RemoteImage(url: url) { phase in
          if let image = phase.image { image.resizable().scaledToFit() } else { Color.clear }
        }
      }
    }
    if let products = save.products, !products.isEmpty {
      Text(copy("products.shop")).font(.headline)
      ForEach(Array(products.enumerated()), id: \.offset) { _, product in
        if let url = URL(string: product.url), ["https", "http"].contains(url.scheme?.lowercased() ?? "") {
          Link([product.title, product.price].compactMap { $0 }.joined(separator: " · "), destination: url)
        }
      }
    }
  }
}
