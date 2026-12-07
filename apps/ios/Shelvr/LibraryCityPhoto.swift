import ShelvrKit
import SwiftUI

struct LibraryCityPhoto: View {
  let city: LibraryCity
  var height: CGFloat?
  @State private var failures = Set<URL>()

  static func candidates(for city: LibraryCity) -> [URL] {
    let resource = "library-city-" + LibraryCity.coverName(city.city)
    let curated = Bundle.main.url(forResource: resource, withExtension: "jpg")
      ?? Bundle.main.url(forResource: resource, withExtension: "jpg", subdirectory: "CityPictures")
    return city.coverCandidates(curated: curated)
  }

  var body: some View {
    if let source = Self.candidates(for: city).first(where: { !failures.contains($0) }) {
      if let height {
        Color.clear.frame(height: height).overlay { photo(source) }
      } else { photo(source) }
    }
  }

  @ViewBuilder private func photo(_ source: URL) -> some View {
    if source.isFileURL, let image = UIImage(contentsOfFile: source.path) {
      Image(uiImage: image).resizable().scaledToFill()
    } else {
      AsyncImage(url: source) { phase in
        switch phase {
        case let .success(image): image.resizable().scaledToFill()
        case .failure: Color.clear.task { failures.insert(source) }
        default: Color.clear
        }
      }
    }
  }
}
