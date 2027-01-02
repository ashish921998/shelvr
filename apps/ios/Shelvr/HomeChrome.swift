import MapKit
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
      .scaleEffect(configuration.isPressed && !reduceMotion ? 0.97 : 1)
      .opacity(configuration.isPressed ? 0.7 : 1)
      .animation(configuration.isPressed ? .easeOut(duration: 0.12) : .spring(duration: 0.3, bounce: 0),
        value: configuration.isPressed)
  }
}

struct HomeChromePalette {
  var background, frame, surface: Color
  let foreground, muted, primaryText, border, secondaryBorder, ink, onInk: Color
  let action, onAction, stroke, well: Color
  let mapStyle: MapStyle
  let stampInks: [Color]
  let tripDays: [Color]
  let onTripDay: Color
  let danger: Color
  let shadow = Color(rgb: 0x2b2418)
  let ticket = Color(rgb: 0xfff2d1)
  let honey = ShelvrStyle.accent
  let highlight = ShelvrStyle.accent.opacity(0.13)
  let onHoney = Color(rgb: 0x1e1b16)
  let onTicket = Color.black
  let onPhoto = Color.white
  private let raisedSurface: Color?

  init(_ scheme: ColorScheme) {
    background = Color(.background)
    foreground = Color(.foreground)
    muted = Color(.muted)
    if scheme == .light {
      frame = .white
      surface = Color(rgb: 0xfffdf8)
      primaryText = Color(rgb: 0x935d09)
      border = Color(rgb: 0xece3d1)
      secondaryBorder = Color(rgb: 0xa17f55)
      ink = Color(rgb: 0x1e1b16)
      onInk = .white
      action = ink
      onAction = onInk
      stroke = .clear
      well = background
      mapStyle = .standard
      raisedSurface = nil
      stampInks = [0xb3261e, 0x176b3a, 0x1f56b8, 0x6b3fb0, 0x095f63, 0x7d5100].map(Color.init(rgb:))
      tripDays = [0xc25100, 0x15803d, 0x7a45c9, 0x8f6b00, 0x2563c9].map(Color.init(rgb:))
      onTripDay = .white
      danger = Color(rgb: 0xa8452a)
    } else {
      frame = Color(rgb: 0x25221d)
      surface = frame
      primaryText = Color(rgb: 0xf0b860)
      border = Color(rgb: 0x3d382f)
      secondaryBorder = Color(rgb: 0x927650)
      ink = Color(rgb: 0xf3eee6)
      onInk = Color(rgb: 0x171512)
      action = ink
      onAction = onInk
      stroke = border
      well = foreground.opacity(0.06)
      mapStyle = .standard(emphasis: .muted, pointsOfInterest: .excludingAll)
      raisedSurface = Color(rgb: 0x2e2a24)
      stampInks = [0xf08b80, 0x6fcf8c, 0x7fabf5, 0xb79af2, 0x52cbd0, 0xe3b45a].map(Color.init(rgb:))
      tripDays = [0xe8833a, 0x3fae62, 0xa98bf0, 0xe3c24a, 0x6f9cf5].map(Color.init(rgb:))
      onTripDay = Color(rgb: 0x191510)
      danger = Color(rgb: 0xe07a58)
    }
  }

  func tripDay(_ day: Int) -> Color {
    day < 1 ? muted : tripDays[(day - 1) % tripDays.count]
  }

  var raised: HomeChromePalette {
    guard let raisedSurface else { return self }
    var palette = self
    palette.background = frame
    palette.frame = raisedSurface
    palette.surface = raisedSurface
    return palette
  }
}

extension EnvironmentValues {
  @Entry var palette = HomeChromePalette(.light)
}

struct PaletteEnvironment: ViewModifier {
  @Environment(\.colorScheme) private var scheme

  func body(content: Content) -> some View {
    content.environment(\.palette, HomeChromePalette(scheme))
  }
}

private extension Color {
  init(rgb: UInt32) {
    self.init(red: Double((rgb >> 16) & 255) / 255,
      green: Double((rgb >> 8) & 255) / 255, blue: Double(rgb & 255) / 255)
  }
}
