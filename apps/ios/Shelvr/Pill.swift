import SwiftUI

extension Font {
  static func display(_ size: CGFloat, relativeTo style: Font.TextStyle) -> Font {
    .custom(UIFont.displayName, size: size, relativeTo: style)
  }
}

extension UIFont {
  static let displayName = "BricolageGrotesque-DisplayBold"
}

extension View {
  func displayFont(_ size: CGFloat, relativeTo style: Font.TextStyle) -> some View {
    font(.display(size, relativeTo: style)).fontDesign(nil)
  }
}

extension View {
  func pill(_ palette: HomeChromePalette, radius: CGFloat = 20) -> some View {
    background(palette.frame, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
  }

  func inkButton(_ palette: HomeChromePalette) -> some View {
    buttonStyle(.borderedProminent).buttonBorderShape(.capsule).controlSize(.large)
      .tint(palette.ink).foregroundStyle(palette.onInk)
  }
}

struct MetaLine: View {
  struct Part {
    var symbol: String?
    let text: String
  }

  let parts: [Part]
  @ScaledMetric(relativeTo: .caption) private var pinWidth = 8.5

  var body: some View {
    HStack(spacing: 5) {
      ForEach(parts.indices, id: \.self) { index in
        let part = parts[index]
        if index > 0 { Circle().frame(width: 2.5, height: 2.5) }
        if part.symbol == "mappin" {
          TeardropPin().fill(style: FillStyle(eoFill: true)).frame(width: pinWidth, height: pinWidth * 4 / 3)
        } else if let symbol = part.symbol { Image(systemName: symbol).imageScale(.small) }
        Text(part.text)
      }
    }
    .font(.caption.weight(.semibold))
    .foregroundStyle(Color(.muted))
    .lineLimit(1)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(parts.map(\.text).joined(separator: ", "))
  }
}
