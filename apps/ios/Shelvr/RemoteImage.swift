import SwiftUI

struct RemoteImage<Content: View>: View {
  let url: URL?
  var pixels = 1600
  @ViewBuilder let content: (AsyncImagePhase) -> Content
  @State private var phase: AsyncImagePhase = .empty

  var body: some View {
    content(phase).task(id: url) {
      phase = url.flatMap { PlacePhotos.shared.cached(.cover($0, pixels: pixels)) }.map { .success(Image(uiImage: $0)) } ?? .empty
      let loaded = await PlacePhotos.shared.phase(for: url, pixels: pixels)
      if !Task.isCancelled { phase = loaded }
    }
  }
}

extension PlacePhotos {
  func phase(for url: URL?, pixels: Int) async -> AsyncImagePhase {
    guard let url else { return .empty }
    guard let image = await photo(for: .cover(url, pixels: pixels)) else {
      return .failure(URLError(.cannotDecodeContentData))
    }
    return .success(Image(uiImage: image))
  }
}

extension RemoteImage {
  init<Loaded: View, Placeholder: View>(url: URL?, pixels: Int = 1600, @ViewBuilder content: @escaping (Image) -> Loaded,
    @ViewBuilder placeholder: @escaping () -> Placeholder) where Content == _ConditionalContent<Loaded, Placeholder> {
    self.init(url: url, pixels: pixels) { phase in
      if let image = phase.image { content(image) } else { placeholder() }
    }
  }
}
