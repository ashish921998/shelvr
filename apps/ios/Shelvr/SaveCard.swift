import ShelvrKit
import SwiftUI

struct SaveCard: View {
  let save: LibrarySave
  var radius: CGFloat = 28
  var footnote: String?
  @Environment(\.palette) private var palette

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      LibrarySaveRow(save: save, style: .featured)
        .frame(maxWidth: .infinity, alignment: .leading)
      if let footnote, !footnote.isEmpty {
        Text(footnote).font(.caption).foregroundStyle(.secondary).lineLimit(2)
      }
    }
    .padding(10).frame(maxWidth: .infinity, alignment: .leading).pill(palette, radius: radius)
  }
}
