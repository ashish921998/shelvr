import ImageIO
import PhotosUI
import ShelvrKit
import SwiftUI

struct TripCoverHeader: View {
  let id: String
  let cover: String?
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @State private var picked: PhotosPickerItem?
  @State private var image: UIImage?
  @State private var busy = false
  @State private var failed = false

  var body: some View {
    let pickTitle = copy(cover == nil ? "tripSetup.cover" : "tripSetup.changeCover")
    VStack(alignment: .leading, spacing: 10) {
      if let image {
        Image(uiImage: image).resizable().scaledToFill()
          .frame(maxWidth: .infinity).frame(height: 170)
          .clipShape(RoundedRectangle(cornerRadius: 14))
          .accessibilityHidden(true)
      }
      HStack {
        PhotosPicker(selection: $picked, matching: .images) {
          Label(pickTitle, systemImage: "photo")
        }
        Spacer()
        if busy { ProgressView() }
        else if cover != nil {
          Button(copy("tripSetup.removeCover"), role: .destructive) { Task { await save(nil) } }.buttonStyle(.borderless)
        }
      }
      .font(.subheadline.weight(.semibold))
      if failed { Text(copy("tripSetup.coverFailed")).font(.footnote).foregroundStyle(palette.muted) }
    }
    .disabled(busy)
    .task(id: cover) { image = cover.flatMap(TripCoverImage.image) }
    .onChange(of: picked) { _, item in
      guard let item else { return }
      busy = true
      failed = false
      Task {
        defer { picked = nil }
        do {
          guard let data = try await item.loadTransferable(type: Data.self), let jpeg = TripCoverImage.jpeg(data) else { throw CocoaError(.fileReadCorruptFile) }
          await save(jpeg.base64EncodedString())
        } catch {
          busy = false
          failed = true
        }
      }
    }
  }

  private func save(_ value: String?) async {
    busy = true
    failed = false
    defer { busy = false }
    do { try await backend.setTripCover(id, cover: value) } catch { failed = true }
  }
}

enum TripCoverImage {
  static func jpeg(_ data: Data) -> Data? {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
    for size in [640, 400, 240] {
      let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: size]
      if let thumbnail = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
        let jpeg = UIImage(cgImage: thumbnail).jpegData(compressionQuality: 0.68), jpeg.count <= 72_000 { return jpeg }
    }
    return nil
  }

  static func image(_ base64: String) -> UIImage? {
    Data(base64Encoded: base64).flatMap(UIImage.init(data:))
  }
}
