import SwiftUI
import UIKit

enum DisplayStyle {
  case largeTitle, title, title3

  fileprivate var size: CGFloat {
    switch self {
    case .largeTitle: 34
    case .title: 30
    case .title3: 22
    }
  }

  fileprivate var textStyle: Font.TextStyle {
    switch self {
    case .largeTitle: .largeTitle
    case .title: .title
    case .title3: .title3
    }
  }
}

extension UIFont {
  fileprivate static let displayName = "BricolageGrotesque-DisplayBold"

  static func rounded(_ style: UIFont.TextStyle, _ traits: UIFontDescriptor.SymbolicTraits = []) -> UIFont {
    let base = UIFont.preferredFont(forTextStyle: style).fontDescriptor
    return UIFont(descriptor: base.withDesign(.rounded)?.withSymbolicTraits(traits) ?? base, size: 0)
  }

  static func rounded(size: CGFloat, weight: UIFont.Weight) -> UIFont {
    let base = UIFont.systemFont(ofSize: size, weight: weight)
    return base.fontDescriptor.withDesign(.rounded).map { UIFont(descriptor: $0, size: size) } ?? base
  }
}

extension View {
  func displayFont(_ style: DisplayStyle) -> some View {
    font(.custom(UIFont.displayName, size: style.size, relativeTo: style.textStyle)).fontDesign(nil)
  }

  func brandFont(_ size: CGFloat, relativeTo style: Font.TextStyle = .title) -> some View {
    font(.custom("CrimsonProRoman-Regular", size: size, relativeTo: style)).fontDesign(nil)
  }

  func sheetTitle(_ title: some StringProtocol) -> some View {
    navigationTitle(title).toolbarTitleDisplayMode(.inlineLarge)
  }
}

enum NavigationBarTypography {
  @MainActor static func install() {
    apply()
    NotificationCenter.default.addObserver(forName: UIContentSizeCategory.didChangeNotification, object: nil, queue: .main) { _ in
      MainActor.assumeIsolated { apply() }
    }
  }

  @MainActor private static func apply() {
    let display = UIFont(name: UIFont.displayName, size: DisplayStyle.largeTitle.size)
      .map { UIFontMetrics(forTextStyle: .largeTitle).scaledFont(for: $0) }
    let large: [NSAttributedString.Key: Any] = [.font: display ?? UIFont.rounded(.largeTitle, .traitBold)]
    let inline: [NSAttributedString.Key: Any] = [.font: UIFont.rounded(.headline)]
    UINavigationBar.appearance().largeTitleTextAttributes = large
    UINavigationBar.appearance().titleTextAttributes = inline
    let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
    for bar in windows.flatMap({ navigationBars(in: $0) }) {
      bar.largeTitleTextAttributes = large
      bar.titleTextAttributes = inline
    }
  }

  @MainActor private static func navigationBars(in view: UIView) -> [UINavigationBar] {
    (view as? UINavigationBar).map { [$0] } ?? view.subviews.flatMap { navigationBars(in: $0) }
  }
}
