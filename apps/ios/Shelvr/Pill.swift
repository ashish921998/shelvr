import SwiftUI

extension View {
  func pill(_ palette: HomeChromePalette, radius: CGFloat = ShelvrStyle.Radius.card) -> some View {
    background(palette.frame, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
      .overlay { RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(palette.stroke) }
  }

  func inkButton(_ palette: HomeChromePalette) -> some View {
    buttonStyle(InkButtonStyle(palette: palette)).buttonBorderShape(.capsule).controlSize(.large)
  }
}

private struct InkButtonStyle: PrimitiveButtonStyle {
  let palette: HomeChromePalette

  func makeBody(configuration: Configuration) -> some View {
    InkButtonBody(configuration: configuration, palette: palette)
  }
}

private struct InkButtonBody: View {
  let configuration: PrimitiveButtonStyleConfiguration
  let palette: HomeChromePalette
  @Environment(\.isEnabled) private var isEnabled

  var body: some View {
    BorderedProminentButtonStyle().makeBody(configuration: configuration)
      .tint(palette.action).foregroundStyle(isEnabled ? palette.onAction : Color.secondary)
  }
}

struct MetaLine: View {
  enum Icon {
    case pin
    case system(String)
  }

  struct Part {
    var icon: Icon?
    let text: String
  }

  let parts: [Part]
  @Environment(\.palette) private var palette
  @Environment(\.dynamicTypeSize) private var typeSize
  @ScaledMetric(relativeTo: .caption) private var pinWidth = 8.5

  var body: some View {
    Group {
      if typeSize.isAccessibilitySize {
        VStack(alignment: .leading, spacing: 2) {
          ForEach(parts.indices, id: \.self) { index in
            HStack(alignment: .firstTextBaseline, spacing: 5) {
              icon(parts[index].icon)
              Text(parts[index].text)
            }
          }
        }
      } else {
        HStack(spacing: 5) {
          ForEach(parts.indices, id: \.self) { index in
            if index > 0 { Circle().frame(width: 2.5, height: 2.5) }
            icon(parts[index].icon)
            Text(parts[index].text)
          }
        }
        .lineLimit(1)
      }
    }
    .font(.caption.weight(.semibold))
    .foregroundStyle(palette.muted)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(parts.map(\.text).joined(separator: ", "))
  }

  @ViewBuilder private func icon(_ icon: Icon?) -> some View {
    switch icon {
    case .pin: PlacePinGlyph(width: pinWidth)
    case let .system(symbol): Image(systemName: symbol).imageScale(.small)
    case nil: EmptyView()
    }
  }
}

struct PlanStopBadge: View {
  let number: Int
  let color: Color
  let onColor: Color
  @ScaledMetric(relativeTo: .caption2) private var side: CGFloat = 20

  var body: some View {
    Text("\(number)").font(.caption2.bold()).monospacedDigit().foregroundStyle(onColor)
      .frame(width: min(side, 32), height: min(side, 32)).minimumScaleFactor(0.6)
      .background(Circle().fill(color))
      .overlay(Circle().stroke(.white, lineWidth: 1.5))
  }
}

struct TileRow<Tile: View, Trailing: View>: View {
  let title: String
  var titleLines: Int? = 2
  let subtitle: String?
  var subtitleLines: Int? = 1
  let palette: HomeChromePalette
  @ViewBuilder let tile: Tile
  @ViewBuilder let trailing: Trailing

  var body: some View {
    HStack(spacing: ShelvrStyle.Space.row) {
      tile
        .placeTile()
        .accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 2) {
        Text(title).font(.subheadline.bold()).lineLimit(titleLines)
        if let subtitle, !subtitle.isEmpty {
          Text(subtitle).font(.caption.weight(.semibold)).foregroundStyle(palette.muted).lineLimit(subtitleLines)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .accessibilityElement(children: .combine)
      trailing
    }
  }
}

extension TileRow where Trailing == EmptyView {
  init(title: String, subtitle: String?, palette: HomeChromePalette, @ViewBuilder tile: () -> Tile) {
    self.init(title: title, subtitle: subtitle, palette: palette, tile: tile) { EmptyView() }
  }
}

struct CoverButton: View {
  let symbol: String
  var size: CGFloat = 40
  var font: Font?
  var fill: AnyShapeStyle = AnyShapeStyle(.ultraThinMaterial)

  var body: some View {
    Image(systemName: symbol)
      .font(font ?? .system(size: size * 0.4, weight: .semibold))
      .frame(width: size, height: size)
      .background(fill, in: Circle())
      .contentShape(Circle())
  }
}

struct CoverWash<Fill: View>: View {
  let height: CGFloat
  let opacity: Double
  var fade: [Color] = [.black, .clear]
  @ViewBuilder let fill: Fill

  var body: some View {
    Color.clear.frame(height: height).frame(maxWidth: .infinity)
      .overlay { fill }
      .blur(radius: 40).opacity(opacity)
      .clipped()
      .mask(LinearGradient(colors: fade, startPoint: .top, endPoint: .bottom))
      .accessibilityHidden(true)
  }
}

struct PaletteList<Content: View>: View {
  @ViewBuilder let content: Content

  var body: some View {
    List { content.modifier(PaletteRow()) }
  }
}

struct PaletteForm<Content: View>: View {
  @ViewBuilder let content: Content

  var body: some View {
    Form { content.modifier(PaletteRow()) }
  }
}

extension View {
  func paletteSheet() -> some View { modifier(PaletteSheet()) }
}

private struct PaletteSheet: ViewModifier {
  @Environment(\.colorScheme) private var scheme

  func body(content: Content) -> some View {
    let palette = HomeChromePalette(scheme).raised
    content.environment(\.palette, palette).scrollContentBackground(.hidden).presentationBackground(palette.background)
  }
}

private struct PaletteRow: ViewModifier {
  @Environment(\.palette) private var palette
  @Environment(\.colorScheme) private var scheme

  func body(content: Content) -> some View {
    content.listRowBackground(scheme == .dark ? RowBackground(rest: palette.frame, pressed: palette.border) : nil)
  }
}

private struct RowBackground: UIViewRepresentable {
  let rest, pressed: Color

  func makeUIView(context: Context) -> RowBackgroundView { RowBackgroundView() }

  func updateUIView(_ view: RowBackgroundView, context: Context) {
    view.colors = (UIColor(rest), UIColor(pressed))
  }
}

private final class RowBackgroundView: UIView {
  var colors = (rest: UIColor.clear, pressed: UIColor.clear) { didSet { refresh() } }
  private weak var cell: UICollectionViewCell?
  private var observations: [NSKeyValueObservation] = []

  override func didMoveToWindow() {
    super.didMoveToWindow()
    var view = superview
    while let current = view, !(current is UICollectionViewCell) { view = current.superview }
    cell = view as? UICollectionViewCell
    observations = [cell?.observe(\.isHighlighted) { [weak self] _, _ in MainActor.assumeIsolated { self?.refresh() } },
                    cell?.observe(\.isSelected) { [weak self] _, _ in MainActor.assumeIsolated { self?.refresh() } }].compactMap { $0 }
    refresh()
  }

  private func refresh() {
    let pressed = cell.map { $0.isHighlighted || $0.isSelected } ?? false
    backgroundColor = pressed ? colors.pressed : colors.rest
  }
}
