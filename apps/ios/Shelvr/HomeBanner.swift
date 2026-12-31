import ShelvrInbox
import SwiftUI

struct HomeBanner: View {
  let title: String
  var detail: String?
  let action: String
  var expires = true
  let perform: () -> Void
  let dismiss: () -> Void

  @Environment(\.copy) private var copy
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
  @Environment(\.accessibilitySwitchControlEnabled) private var switchControl
  @Environment(\.palette) private var palette

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: 16)
    ViewThatFits(in: .horizontal) {
      HStack(spacing: 4) {
        message.fixedSize()
        Spacer(minLength: 4)
        actions(palette)
      }
      VStack(alignment: .leading, spacing: 2) {
        message.fixedSize(horizontal: false, vertical: true)
        actions(palette).padding(.leading, -8)
      }
      .padding(.top, 8)
    }
    .font(.subheadline)
    .foregroundStyle(palette.foreground)
    .padding(.leading, 14)
    .padding(.trailing, 4)
    .padding(.vertical, 4)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(palette.surface, in: shape)
    .overlay { shape.strokeBorder(palette.border).allowsHitTesting(false) }
    .shadow(color: palette.shadow.opacity(0.19), radius: 8, y: 3)
    .onChange(of: voiceOver, initial: true) { _, enabled in
      if enabled { AccessibilityNotification.Announcement([title, detail].compactMap(\.self).joined(separator: ". ")).post() }
    }
    .task(id: voiceOver || switchControl) {
      guard expires, !voiceOver, !switchControl else { return }
      try? await Task.sleep(for: .seconds(8))
      if !Task.isCancelled { dismiss() }
    }
  }

  private var message: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(title).fontWeight(detail == nil ? .regular : .semibold)
      if let detail { Text(detail).font(.footnote).foregroundStyle(palette.muted) }
    }
    .accessibilityElement(children: .combine)
  }

  private func actions(_ palette: HomeChromePalette) -> some View {
    HStack(spacing: 0) {
      Button(action: perform) {
        Text(action).fontWeight(.semibold)
          .fixedSize(horizontal: false, vertical: true)
          .padding(.horizontal, 8)
          .frame(minWidth: 44, minHeight: 44)
          .contentShape(Rectangle())
      }
      .foregroundStyle(palette.primaryText)
      Button(action: dismiss) {
        Image(systemName: "xmark").font(.footnote.weight(.semibold))
          .frame(width: ShelvrStyle.hitTarget, height: ShelvrStyle.hitTarget)
          .contentShape(Rectangle())
      }
      .foregroundStyle(palette.muted)
      .accessibilityLabel(copy("common.dismiss"))
    }
    .buttonStyle(HomeChromePressStyle())
  }
}
