import ShelvrInbox
import ShelvrKit
import SwiftUI

@main
struct ShelvrApp: App {
  @UIApplicationDelegateAdaptor(PushDevice.self) private var pushDevice
  @State private var backend = AppEnvironment.sharedBackend
  @State private var copy = Copy()
  @Environment(\.scenePhase) private var scenePhase

  init() {
    Analytics.start()
    Self.styleNavigationTitles()
    NotificationCenter.default.addObserver(forName: UIContentSizeCategory.didChangeNotification, object: nil, queue: .main) { _ in
      MainActor.assumeIsolated { Self.styleNavigationTitles() }
    }
  }

  @MainActor private static func styleNavigationTitles() {
    let rounded = { (style: UIFont.TextStyle, traits: UIFontDescriptor.SymbolicTraits) -> UIFont in
      let base = UIFont.preferredFont(forTextStyle: style).fontDescriptor
      return UIFont(descriptor: base.withDesign(.rounded)?.withSymbolicTraits(traits) ?? base, size: 0)
    }
    let display = UIFont(name: UIFont.displayName, size: 34).map { UIFontMetrics(forTextStyle: .largeTitle).scaledFont(for: $0) }
    let large: [NSAttributedString.Key: Any] = [.font: display ?? rounded(.largeTitle, .traitBold)]
    let inline: [NSAttributedString.Key: Any] = [.font: rounded(.headline, [])]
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

  var body: some Scene {
    WindowGroup {
      RootView()
        .modifier(PaletteEnvironment())
        .modifier(SpotlightSync())
        .environmentObject(pushDevice)
        .modifier(PushRegistrationView(device: pushDevice))
        .environment(backend)
        .environment(\.copy, copy)
        .task { await backend.start() }
        .onChange(of: scenePhase) { _, phase in
          if phase == .active || phase == .background { Analytics.active(phase == .active) }
          if phase == .active { Task { await backend.start() } }
        }
    }
  }
}

extension AppEnvironment {
  @MainActor static let sharedBackend = Backend(environment: .current)
  static let current: AppEnvironment = {
    do {
      return try AppEnvironment(infoDictionary: Bundle.main.infoDictionary ?? [:])
    } catch {
      fatalError("Shelvr build configuration is invalid: \(error)")
    }
  }()
}

extension EnvironmentValues {
  @Entry var copy = Copy()
}
