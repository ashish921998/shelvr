import ShelvrInbox
import SwiftUI

struct HomeBar: View {
  @Binding var tab: HomeTab
  let add: () -> Void
  let goOut: () -> Void

  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  private let buttonSide: CGFloat = 48

  var body: some View {
    let destination: HomeTab = tab == .map ? .explore : .map
    HStack(spacing: ShelvrStyle.Space.related) {
      actionButton(copy(destination.titleKey), symbol: destination == .map ? "map.fill" : "bookmark.fill") {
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

      actionButton(copy("plan.goOut"), symbol: "signpost.right.and.left.fill", action: goOut)
    }
    .padding(6)
    .mapChrome(Capsule(), palette: palette)
    .padding(.horizontal, ShelvrStyle.Space.inset)
    .foregroundStyle(palette.foreground)
    .buttonStyle(HomeBarPressStyle())
    .sensoryFeedback(.selection, trigger: tab)
  }

  private func actionButton(_ title: String, symbol: String, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      VStack(spacing: 2) {
        Image(systemName: symbol)
          .font(.headline.weight(.semibold))
        Text(title)
          .font(.caption.weight(.semibold))
          .lineLimit(1)
          .minimumScaleFactor(0.75)
      }
      .dynamicTypeSize(...DynamicTypeSize.xLarge)
      .frame(width: 84)
      .frame(minHeight: buttonSide)
      .id(symbol)
      .transition(.blurReplace)
      .contentShape(Rectangle())
    }
    .accessibilityLabel(title)
    .accessibilityShowsLargeContentViewer { Label(title, systemImage: symbol) }
  }
}
