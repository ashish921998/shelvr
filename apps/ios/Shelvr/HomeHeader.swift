import SwiftUI

enum HomeTab: CaseIterable {
  case calendar, map, explore, search

  var titleKey: String {
    switch self {
    case .calendar: "navigation.calendar"
    case .map: "navigation.map"
    case .explore: "navigation.explore"
    case .search: "navigation.search"
    }
  }

  var symbol: String {
    switch self {
    case .calendar: "calendar"
    case .map: "map"
    case .explore: "square.stack"
    case .search: "magnifyingglass"
    }
  }
}

struct HomeTabBar: View {
  @Binding var selection: HomeTab
  @Environment(\.copy) private var copy
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    HStack(spacing: 0) {
      ForEach(HomeTab.allCases, id: \.self) { tab in
        let selected = tab == selection
        Button { selection = tab } label: {
          VStack(spacing: 4) {
            Image(systemName: tab.symbol)
              .symbolVariant(selected ? .fill : .none)
              .font(.system(size: 20, weight: .medium))
              .frame(height: 26)
            if !typeSize.isAccessibilitySize {
              Text(copy(tab.titleKey)).font(.caption.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.8)
            }
          }
          .foregroundStyle(selected ? Color.white : Color.white.opacity(0.55))
          .frame(maxWidth: .infinity, minHeight: 52)
          .contentShape(Rectangle())
        }
        .buttonStyle(HomeBarPressStyle())
        .accessibilityLabel(copy(tab.titleKey))
        .accessibilityAddTraits(selected ? [.isSelected, .isButton] : .isButton)
        .accessibilityShowsLargeContentViewer { Label(copy(tab.titleKey), systemImage: tab.symbol) }
      }
    }
    .padding(.horizontal, 16)
    .padding(.top, 8)
    .padding(.bottom, 2)
    .sensoryFeedback(.selection, trigger: selection)
  }
}

struct HomeHeader<Title: View, Extra: View>: View {
  let palette: HomeChromePalette
  let open: (String) -> Void
  @ViewBuilder let title: Title
  @ViewBuilder let extra: Extra
  @Environment(\.copy) private var copy

  var body: some View {
    HStack(spacing: 10) {
      Image(systemName: "mappin")
        .font(.system(size: 17, weight: .bold))
        .frame(width: 44, height: 44)
        .background(palette.frame, in: RoundedRectangle(cornerRadius: 14))
        .accessibilityHidden(true)
      title
      Spacer(minLength: 8)
      extra
      Button { open("/add-spots") } label: {
        Image(systemName: "plus").font(.system(size: 18, weight: .bold))
          .foregroundStyle(palette.onInk)
          .frame(width: 44, height: 44)
          .background(palette.ink, in: Circle())
      }
      .accessibilityLabel(copy("common.add"))
      Button { open("/profile") } label: {
        Image(systemName: "person.fill").font(.system(size: 18, weight: .semibold))
          .foregroundStyle(palette.muted)
          .frame(width: 44, height: 44)
          .background(palette.frame, in: Circle())
      }
      .accessibilityLabel(copy("navigation.profile"))
    }
    .foregroundStyle(palette.foreground)
    .buttonStyle(HomeChromePressStyle())
  }
}

extension HomeHeader where Extra == EmptyView {
  init(palette: HomeChromePalette, open: @escaping (String) -> Void, @ViewBuilder title: () -> Title) {
    self.init(palette: palette, open: open, title: title, extra: { EmptyView() })
  }
}

struct HomeHeaderTitle: View {
  let title: String
  let subtitle: String?
  var chevron = false
  let palette: HomeChromePalette

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 4) {
        Text(title).font(.headline.weight(.bold)).lineLimit(1)
        if chevron {
          Image(systemName: "chevron.down").font(.system(size: 13, weight: .bold))
            .foregroundStyle(palette.muted).accessibilityHidden(true)
        }
      }
      if let subtitle {
        Text(subtitle).font(.subheadline).foregroundStyle(palette.muted).lineLimit(1)
      }
    }
    .frame(minHeight: 44, alignment: .leading)
    .contentShape(Rectangle())
    .accessibilityElement(children: .combine)
  }
}
