import MapKit
import ShelvrKit
import SwiftUI

struct HomeChromePressStyle: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label.opacity(configuration.isPressed ? 0.7 : 1)
  }
}

struct HomeBarPressStyle: ButtonStyle {
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .scaleEffect(configuration.isPressed && !reduceMotion ? 0.86 : 1)
      .opacity(configuration.isPressed ? 0.7 : 1)
      .animation(.spring(duration: 0.3, bounce: 0.45), value: configuration.isPressed)
  }
}

struct HomeActionCard: View {
  enum Emphasis { case primary, standard, secondary }

  let title: String
  let detail: String
  let symbol: String
  let palette: HomeChromePalette
  var emphasis: Emphasis = .standard
  let action: () -> Void

  var body: some View {
    let primary = emphasis == .primary
    let secondary = emphasis == .secondary
    let shape = RoundedRectangle(cornerRadius: 18)
    Button(action: action) {
      HStack(spacing: 14) {
        Image(systemName: symbol)
          .font(.system(size: secondary ? 19 : 24, weight: .medium))
          .foregroundStyle(secondary ? palette.muted : palette.primaryText)
          .frame(width: secondary ? 40 : 52, height: secondary ? 40 : 52)
          .background(secondary ? palette.background : palette.primaryText.opacity(0.10),
            in: RoundedRectangle(cornerRadius: 12))
          .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 3) {
          Text(title).font(secondary ? .headline.bold() : .title3.bold())
            .foregroundStyle(palette.foreground)
          Text(detail).font(.subheadline)
            .foregroundStyle(palette.muted)
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        Image(systemName: "chevron.right")
          .font(.system(size: 12, weight: .semibold))
          .foregroundStyle(palette.muted)
          .accessibilityHidden(true)
      }
      .padding(secondary ? 12 : 16)
      .background {
        shape.fill(palette.surface)
        if primary { shape.fill(palette.accent.opacity(0.13)) }
      }
      .overlay { shape.strokeBorder(primary ? palette.primaryText.opacity(0.30) : palette.border) }
      .contentShape(shape)
    }
    .buttonStyle(HomeChromePressStyle())
    .accessibilityLabel(Text(title))
    .accessibilityHint(Text(detail))
  }
}

struct HomeChromePalette {
  var background, frame, surface: Color
  let foreground, muted, primaryText, border, ink, onInk, accent: Color
  let action, onAction, stroke, well, window, windowText: Color
  let mapStyle: MapStyle
  let stampInks: [Color]
  let shadow = Color(rgb: 0x2b2418)
  private let raisedSurface: Color?
  private let quietIcons: Bool

  init(_ scheme: ColorScheme, accent choice: AccentChoice = .classic) {
    let text: UInt32
    background = Color(.background)
    foreground = Color(.foreground)
    muted = Color(.muted)
    if scheme == .light {
      frame = .white
      surface = Color(rgb: 0xfffdf8)
      text = 0x935d09
      border = Color(rgb: 0xece3d1)
      ink = Color(rgb: 0x1e1b16)
      onInk = .white
      action = ink
      onAction = onInk
      stroke = .clear
      well = background
      window = .black
      windowText = .white
      mapStyle = .standard
      raisedSurface = nil
      quietIcons = false
      stampInks = [0xb3261e, 0x176b3a, 0x1f56b8, 0x6b3fb0, 0x095f63, 0x7d5100].map(Color.init(rgb:))
    } else {
      frame = Color(rgb: 0x25221d)
      surface = frame
      text = 0xf0b860
      border = Color(rgb: 0x3d382f)
      ink = Color(rgb: 0xf3eee6)
      onInk = Color(rgb: 0x171512)
      action = ink
      onAction = onInk
      stroke = border
      well = foreground.opacity(0.06)
      window = Color(rgb: 0x0c0b09)
      windowText = foreground
      mapStyle = .standard(emphasis: .muted, pointsOfInterest: .excludingAll)
      raisedSurface = Color(rgb: 0x2e2a24)
      quietIcons = true
      stampInks = [0xf08b80, 0x6fcf8c, 0x7fabf5, 0xb79af2, 0x52cbd0, 0xe3b45a].map(Color.init(rgb:))
    }
    primaryText = Color(rgb: choice == .classic ? text : choice.tones(dark: scheme == .dark).text)
    accent = choice.fill
  }

  var raised: HomeChromePalette {
    guard let raisedSurface else { return self }
    var palette = self
    palette.background = frame
    palette.frame = raisedSurface
    palette.surface = raisedSurface
    return palette
  }

  func icon(_ tint: Color) -> Color { quietIcons ? muted : tint }
}

extension AccentChoice {
  var fill: Color { self == .classic ? Color("AccentColor") : Color(rgb: tones(dark: false).fill) }
}

extension EnvironmentValues {
  @Entry var palette = HomeChromePalette(.light)
}

struct PaletteEnvironment: ViewModifier {
  @Environment(\.colorScheme) private var scheme
  @AppStorage(AccentChoice.storageKey) private var accent = AccentChoice.classic.rawValue

  func body(content: Content) -> some View {
    let choice = AccentChoice(stored: accent)
    content.environment(\.palette, HomeChromePalette(scheme, accent: choice)).tint(choice.fill)
  }
}

extension Color {
  init(rgb: UInt32) {
    self.init(red: Double((rgb >> 16) & 255) / 255,
      green: Double((rgb >> 8) & 255) / 255, blue: Double(rgb & 255) / 255)
  }
}
