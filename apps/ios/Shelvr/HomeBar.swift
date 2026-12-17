import ShelvrInbox
import SwiftUI

struct HomeBar: View {
  @Binding var tab: HomeTab
  let add: () -> Void
  let goOut: () -> Void

  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.dynamicTypeSize) private var typeSize
  @ScaledMetric(relativeTo: .callout) private var preferredWidth: CGFloat = 316

  private let buttonSide: CGFloat = 48

  var body: some View {
    let destination: HomeTab = tab == .map ? .explore : .map
    HStack(spacing: ShelvrStyle.Space.tight) {
      actionButton(copy(destination.titleKey), symbol: destination == .map ? "map.fill" : "books.vertical.fill") {
        tab = destination
      }
      .animation(reduceMotion ? nil : .snappy(duration: 0.3), value: tab)

      Button(action: add) {
        Image(systemName: "plus").font(.title2.bold())
          .dynamicTypeSize(...DynamicTypeSize.xLarge)
          .foregroundStyle(palette.onHoney)
          .frame(width: buttonSide, height: buttonSide)
          .background(palette.honey, in: Circle())
          .contentShape(Circle())
      }
      .accessibilityLabel(copy("common.add"))
      .accessibilityShowsLargeContentViewer { Label(copy("common.add"), systemImage: "plus") }

      actionButton(copy("plan.goOut"), symbol: "figure.walk", action: goOut)
    }
    .padding(6)
    .frame(maxWidth: min(420, max(316, preferredWidth)))
    .background {
      Capsule().fill(palette.surface)
        .overlay { Capsule().strokeBorder(palette.border) }
        .shadow(color: palette.shadow.opacity(0.18), radius: 12, y: 4)
    }
    .padding(.horizontal, ShelvrStyle.Space.inset)
    .foregroundStyle(palette.foreground)
    .buttonStyle(HomeBarPressStyle())
    .sensoryFeedback(.selection, trigger: tab)
  }

  private func actionButton(_ title: String, symbol: String, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      ViewThatFits(in: .horizontal) {
        if !typeSize.isAccessibilitySize {
          HStack(spacing: ShelvrStyle.Space.related) {
            Image(systemName: symbol).font(.title3.weight(.semibold))
            Text(title)
          }
          .fixedSize()
        }
        Text(title)
          .lineLimit(1).minimumScaleFactor(0.5)
          .dynamicTypeSize(...DynamicTypeSize.accessibility2)
          .padding(.horizontal, ShelvrStyle.Space.related)
      }
      .font(.callout.weight(.semibold))
      .frame(minWidth: 0, maxWidth: .infinity, minHeight: buttonSide)
      .id(title)
      .transition(.blurReplace)
      .contentShape(Rectangle())
    }
    .accessibilityLabel(title)
    .accessibilityShowsLargeContentViewer { Label(title, systemImage: symbol) }
  }
}
