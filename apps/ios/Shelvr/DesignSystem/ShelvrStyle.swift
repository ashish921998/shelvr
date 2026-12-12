import SwiftUI

enum ShelvrStyle {
  enum Space {
    static let tight: CGFloat = 4
    static let related: CGFloat = 8
    static let row: CGFloat = 12
    static let inset: CGFloat = 16
    static let screen: CGFloat = 20
    static let focus: CGFloat = 24
  }

  enum Radius {
    static let tile: CGFloat = 14
    static let option: CGFloat = 16
    static let action: CGFloat = 18
    static let card: CGFloat = 20
    static let story: CGFloat = 24
  }

  static let hitTarget: CGFloat = 44
  static let tileSide: CGFloat = 52
  static let primaryHeight: CGFloat = 56
  static let compactPrimaryHeight: CGFloat = 52
  static let accent = Color("AccentColor")
}

extension View {
  func placeTile() -> some View {
    frame(width: ShelvrStyle.tileSide, height: ShelvrStyle.tileSide)
      .clipShape(.rect(cornerRadius: ShelvrStyle.Radius.tile, style: .continuous))
  }

  func firstRunTitle() -> some View {
    font(.largeTitle.bold()).tracking(-0.6).accessibilityAddTraits(.isHeader)
  }
}
