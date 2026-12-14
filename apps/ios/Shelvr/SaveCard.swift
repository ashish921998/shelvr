import ShelvrKit
import SwiftUI

struct SaveCard<Accessory: View>: View {
  let save: LibrarySave
  var radius: CGFloat = 28
  var footnote: String?
  @ViewBuilder let accessory: Accessory
  @Environment(\.palette) private var palette
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      HStack(spacing: 0) {
        LibrarySaveRow(save: save, featured: true)
          .frame(maxWidth: .infinity, alignment: .leading)
        accessory
      }
      if let footnote, !footnote.isEmpty {
        Text(footnote).font(.caption).foregroundStyle(.secondary).lineLimit(typeSize.isAccessibilitySize ? nil : 2)
      }
    }
    .padding(10).frame(maxWidth: .infinity, alignment: .leading).pill(palette, radius: radius)
  }
}

extension SaveCard where Accessory == EmptyView {
  init(save: LibrarySave, radius: CGFloat = 28, footnote: String? = nil) {
    self.init(save: save, radius: radius, footnote: footnote) { EmptyView() }
  }
}
