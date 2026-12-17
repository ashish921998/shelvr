import ShelvrInbox
import SwiftUI

struct HomeBar: View {
  @Binding var tab: HomeTab
  let add: () -> Void
  let goOut: () -> Void

  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @ScaledMetric(relativeTo: .callout) private var preferredWidth: CGFloat = 324
  @Namespace private var selection

  var body: some View {
    HStack(spacing: ShelvrStyle.Space.related) {
      viewSwitch
      Button(action: add) {
        Image(systemName: "plus").font(.title2.bold())
          .dynamicTypeSize(...DynamicTypeSize.xLarge)
          .foregroundStyle(palette.onHoney)
          .frame(width: ShelvrStyle.primaryHeight, height: ShelvrStyle.primaryHeight)
          .background(palette.honey, in: Circle())
          .contentShape(Circle())
      }
      .accessibilityLabel(copy("common.add"))
      .accessibilityShowsLargeContentViewer { Label(copy("common.add"), systemImage: "plus") }
      planButton
    }
    .frame(maxWidth: min(420, max(324, preferredWidth)))
    .padding(.horizontal, ShelvrStyle.Space.inset)
    .foregroundStyle(palette.foreground)
    .buttonStyle(HomeBarPressStyle())
    .sensoryFeedback(.selection, trigger: tab)
  }

  private var viewSwitch: some View {
    HStack(spacing: 0) {
      ForEach(HomeTab.allCases, id: \.self) { destination in
        let active = tab == destination
        let symbol = destination == .map ? "map" : "books.vertical"
        let title = copy(destination.titleKey)
        Button {
          tab = destination
        } label: {
          Image(systemName: symbol)
            .symbolVariant(active ? .fill : .none)
            .font(.title3.weight(.semibold))
            .dynamicTypeSize(...DynamicTypeSize.xLarge)
            .foregroundStyle(active ? palette.onAction : palette.muted)
            .frame(maxWidth: .infinity, minHeight: ShelvrStyle.hitTarget)
            .background {
              if active {
                Capsule().fill(palette.action)
                  .matchedGeometryEffect(id: "selectedTab", in: selection)
              }
            }
            .contentShape(Rectangle())
        }
        .accessibilityLabel(title)
        .accessibilityAddTraits(active ? .isSelected : [])
        .accessibilityShowsLargeContentViewer { Label(title, systemImage: symbol) }
      }
    }
    .padding(ShelvrStyle.Space.tight)
    .frame(minWidth: 2 * ShelvrStyle.hitTarget + 2 * ShelvrStyle.Space.tight, maxWidth: .infinity)
    .background(surface)
    .animation(reduceMotion ? nil : .snappy(duration: 0.3), value: tab)
  }

  private var planButton: some View {
    let title = copy("plan.goOut")
    return Button(action: goOut) {
      ViewThatFits(in: .horizontal) {
        HStack(spacing: ShelvrStyle.Space.related) {
          Image(systemName: "figure.walk").font(.title3.weight(.semibold))
          Text(title)
        }
        .fixedSize()
        Text(title).lineLimit(1).minimumScaleFactor(0.5)
      }
      .font(.callout.weight(.semibold))
      .padding(.horizontal, ShelvrStyle.Space.related)
      .frame(minWidth: 0, maxWidth: .infinity, minHeight: ShelvrStyle.compactPrimaryHeight)
      .background(surface)
      .contentShape(Capsule())
    }
    .accessibilityLabel(title)
    .accessibilityShowsLargeContentViewer { Label(title, systemImage: "figure.walk") }
  }

  private var surface: some View {
    Capsule().fill(palette.surface)
      .overlay { Capsule().strokeBorder(palette.border) }
      .shadow(color: palette.shadow.opacity(0.18), radius: 10, y: 3)
  }
}
