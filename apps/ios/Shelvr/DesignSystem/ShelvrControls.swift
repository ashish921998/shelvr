import SwiftUI

struct ShelvrPrimaryStyle: ButtonStyle {
  var compact = false
  var fills = true
  @Environment(\.palette) private var palette
  @Environment(\.isEnabled) private var enabled

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.headline.bold())
      .multilineTextAlignment(.center)
      .fixedSize(horizontal: false, vertical: true)
      .padding(.horizontal, fills ? ShelvrStyle.Space.inset : ShelvrStyle.Space.focus)
      .padding(.vertical, ShelvrStyle.Space.related)
      .frame(maxWidth: fills ? .infinity : nil, minHeight: compact ? ShelvrStyle.compactPrimaryHeight : ShelvrStyle.primaryHeight)
      .foregroundStyle(palette.onInk)
      .background(palette.ink, in: Capsule())
      .contentShape(Capsule())
      .opacity(enabled ? (configuration.isPressed ? 0.78 : 1) : 0.4)
  }
}

struct ShelvrSecondaryStyle: ButtonStyle {
  var fills = false
  @Environment(\.palette) private var palette
  @Environment(\.isEnabled) private var enabled

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.subheadline.weight(.semibold))
      .multilineTextAlignment(.center)
      .padding(.horizontal, ShelvrStyle.Space.inset)
      .padding(.vertical, ShelvrStyle.Space.related)
      .frame(maxWidth: fills ? .infinity : nil, minHeight: ShelvrStyle.hitTarget)
      .foregroundStyle(configuration.role == .destructive ? palette.danger : palette.primaryText)
      .background(palette.surface, in: Capsule())
      .overlay { Capsule().strokeBorder(palette.secondaryBorder) }
      .contentShape(Capsule())
      .opacity(enabled ? (configuration.isPressed ? 0.78 : 1) : 0.4)
  }
}

struct ShelvrHoneyStyle: ButtonStyle {
  @Environment(\.palette) private var palette
  @Environment(\.isEnabled) private var enabled

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.headline.bold())
      .lineLimit(2)
      .multilineTextAlignment(.center)
      .padding(.horizontal, ShelvrStyle.Space.screen)
      .padding(.vertical, ShelvrStyle.Space.related)
      .frame(minHeight: ShelvrStyle.compactPrimaryHeight)
      .foregroundStyle(palette.onHoney)
      .background(palette.honey, in: Capsule())
      .contentShape(Capsule())
      .opacity(enabled ? (configuration.isPressed ? 0.78 : 1) : 0.4)
  }
}

struct ShelvrChoice: View {
  let title: String
  var detail: String?
  var emoji: String?
  var picture: String?
  var prominent = false
  var multiple = false
  let selected: Bool
  let action: () -> Void
  @Environment(\.palette) private var palette
  @Environment(\.dynamicTypeSize) private var size

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: prominent ? ShelvrStyle.Radius.card : ShelvrStyle.Radius.option,
      style: .continuous)
    Button(action: action) {
      HStack(spacing: prominent ? ShelvrStyle.Space.inset : ShelvrStyle.Space.row) {
        if let picture, !size.isAccessibilitySize {
          Color.clear.overlay { FirstRunPicture(name: picture, ext: "jpg").scaledToFill() }
            .placeTile().accessibilityHidden(true)
        } else if let emoji, !size.isAccessibilitySize {
          Text(emoji).font(prominent ? .system(size: 40) : .title2).accessibilityHidden(true)
        }
        VStack(alignment: .leading, spacing: ShelvrStyle.Space.tight) {
          Text(title).font(prominent ? .title2.bold() : .headline.bold())
          if let detail { Text(detail).font(.subheadline).foregroundStyle(palette.muted) }
        }
        .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        Image(systemName: multiple ? (selected ? "checkmark.square.fill" : "square")
          : selected ? "checkmark.circle.fill" : prominent ? "chevron.right" : "circle")
          .font(prominent ? .title3 : .body)
          .foregroundStyle(selected ? palette.primaryText : palette.muted).accessibilityHidden(true)
      }
      .padding(prominent ? 18 : 13)
      .frame(maxWidth: .infinity, minHeight: prominent ? 104 : 54, alignment: .leading)
      .foregroundStyle(palette.foreground)
      .background(selected ? palette.highlight : palette.surface, in: shape)
      .overlay { shape.strokeBorder(selected ? palette.primaryText : palette.border, lineWidth: 1.5) }
      .contentShape(shape)
    }
    .buttonStyle(HomeChromePressStyle())
    .accessibilityAddTraits(selected ? .isSelected : [])
  }
}

struct CityPhotoChoice: View {
  let title: String
  let picture: String
  let selected: Bool
  let action: () -> Void
  @Environment(\.palette) private var palette
  @Environment(\.dynamicTypeSize) private var size

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: ShelvrStyle.Radius.tile, style: .continuous)
    Button(action: action) {
      Text(title).font(.headline.bold()).multilineTextAlignment(.leading)
        .foregroundStyle(.white).shadow(color: .black.opacity(0.45), radius: 2, y: 1)
        .padding(ShelvrStyle.Space.row)
        .frame(maxWidth: .infinity, minHeight: size.isAccessibilitySize ? 116 : 100, alignment: .bottomLeading)
        .background {
          Color.black.overlay { FirstRunPicture(name: picture, ext: "jpg").scaledToFill() }
            .clipped().accessibilityHidden(true)
            .overlay { LinearGradient(colors: [.clear, .black.opacity(0.82)], startPoint: .top, endPoint: .bottom) }
        }
        .overlay(alignment: .topTrailing) {
          if selected {
            Image(systemName: "checkmark.circle.fill").symbolRenderingMode(.palette)
              .foregroundStyle(Color.black, ShelvrStyle.accent)
              .padding(ShelvrStyle.Space.related).accessibilityHidden(true)
          }
        }
        .clipShape(shape)
        .overlay { shape.strokeBorder(selected ? ShelvrStyle.accent : palette.border, lineWidth: selected ? 3 : 1) }
        .contentShape(shape)
    }
    .buttonStyle(HomeChromePressStyle())
    .accessibilityAddTraits(selected ? .isSelected : [])
  }
}
