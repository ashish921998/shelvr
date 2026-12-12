import ShelvrInbox
import ShelvrKit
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
  @Environment(\.palette) private var palette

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
          .foregroundStyle(selected ? palette.windowText : palette.windowText.opacity(0.55))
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
  var badge = true
  @ViewBuilder let title: Title
  @ViewBuilder let extra: Extra
  @Environment(\.copy) private var copy

  var body: some View {
    HStack(spacing: 10) {
      if badge {
        Button { open("/map") } label: { HomeMapBadge(palette: palette) }
          .accessibilityLabel(copy("navigation.map"))
      }
      title
      Spacer(minLength: 8)
      extra
      Button { open("/add-spots") } label: {
        Image(systemName: "plus").font(.system(size: 18, weight: .bold))
          .foregroundStyle(palette.onInk)
          .frame(width: 44, height: 44)
          .background(palette.ink, in: HomeHeaderShape())
      }
      .accessibilityLabel(copy("common.add"))
      Button { open("/profile") } label: {
        Image(systemName: "person.fill").font(.system(size: 18, weight: .semibold))
          .foregroundStyle(palette.muted)
          .frame(width: 44, height: 44)
          .background(palette.frame, in: HomeHeaderShape())
      }
      .accessibilityLabel(copy("navigation.profile"))
    }
    .foregroundStyle(palette.foreground)
    .buttonStyle(HomeChromePressStyle())
    .clearsReservedRegions()
    .keepsOffWindowTop(16)
  }
}

extension HomeHeader where Extra == EmptyView {
  init(palette: HomeChromePalette, open: @escaping (String) -> Void, @ViewBuilder title: () -> Title) {
    self.init(palette: palette, open: open, title: title, extra: { EmptyView() })
  }
}

struct HomeHeaderShape: Shape {
  func path(in rect: CGRect) -> Path {
    RoundedRectangle(cornerRadius: 15, style: .continuous).path(in: rect)
  }
}

struct HomeMapBadge: View {
  let palette: HomeChromePalette
  var side: CGFloat = 44
  @Environment(\.colorScheme) private var scheme

  var body: some View {
    Canvas { context, size in
      context.fill(Path(CGRect(origin: .zero, size: size)), with: .color(palette.frame))
      let block = scheme == .dark ? Color.white.opacity(0.07) : Color.black.opacity(0.055)
      context.translateBy(x: size.width / 2, y: size.height / 2)
      context.rotate(by: .degrees(-18))
      for column in -4...4 {
        for row in -4...4 {
          let rect = CGRect(x: CGFloat(column) * 14 - 5, y: CGFloat(row) * 17 - 7 + CGFloat(column % 2) * 5, width: column % 3 == 0 ? 7 : 11, height: 14)
          context.fill(Path(roundedRect: rect, cornerRadius: 2), with: .color(block))
        }
      }
    }
    .frame(width: side, height: side)
    .overlay { TeardropPin().fill(palette.foreground, style: FillStyle(eoFill: true)).frame(width: side * 0.34, height: side * 0.455) }
    .clipShape(HomeHeaderShape())
  }
}

struct TeardropPin: Shape {
  func path(in rect: CGRect) -> Path {
    let radius = rect.width / 2
    let center = CGPoint(x: rect.midX, y: rect.minY + radius)
    let tip = CGPoint(x: rect.midX, y: rect.maxY)
    let spread = acos(radius / (tip.y - center.y))
    var path = Path()
    path.move(to: tip)
    path.addRelativeArc(center: center, radius: radius, startAngle: .radians(.pi / 2 + spread),
      delta: .radians(2 * .pi - 2 * spread))
    path.closeSubpath()
    let hole = radius * 0.38
    path.addEllipse(in: CGRect(x: center.x - hole, y: center.y - hole, width: hole * 2, height: hole * 2))
    return path
  }
}

struct HomeHeaderTitle: View {
  let title: String
  let subtitle: String?
  var chevron = false
  var font = Font.headline.weight(.bold)
  let palette: HomeChromePalette

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 4) {
        Text(title).font(font).lineLimit(1).minimumScaleFactor(0.6)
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

struct ReservedRegionClearance: ViewModifier {
  @State private var clearance = ReservedClearance()

  func body(content: Content) -> some View {
    content
      .padding(.leading, clearance.leading)
      .padding(.trailing, clearance.trailing)
      .onGeometryChange(for: ReservedClearance.self) { proxy in
        #if compiler(>=6.4.2)
        guard #available(iOS 27.1, *) else { return ReservedClearance() }
        let occluders = proxy.reservedRegions(kind: .occlusion).map(\.frame)
        return ReservedClearance(occluders: occluders, in: CGRect(origin: .zero, size: proxy.size), spacing: 8)
        #else
        return ReservedClearance()
        #endif
      } action: { clearance = $0 }
  }
}

extension View {
  func clearsReservedRegions() -> some View { modifier(ReservedRegionClearance()) }

  func keepsOffWindowTop(_ minimum: CGFloat) -> some View { modifier(WindowTopClearance(minimum: minimum)) }
}

struct WindowTopClearance: ViewModifier {
  let minimum: CGFloat
  @State private var top: CGFloat = 0

  func body(content: Content) -> some View {
    content
      .padding(.top, top)
      .onGeometryChange(for: CGFloat.self) { max(0, minimum - $0.frame(in: .global).minY) } action: { top = $0 }
  }
}
