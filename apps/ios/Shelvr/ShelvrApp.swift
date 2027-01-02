import ShelvrInbox
import ShelvrKit
import SwiftUI

@main
struct ShelvrApp: App {
  private let prepared: Void = DebugLaunch.prepare()
  @UIApplicationDelegateAdaptor(PushDevice.self) private var pushDevice
  @State private var backend = AppEnvironment.sharedBackend
  @State private var copy = Copy()
  @Environment(\.scenePhase) private var scenePhase

  private static var showingCatalog: Bool {
    #if DEBUG
    ProcessInfo.processInfo.arguments.contains("-ShelvrDesign")
    #else
    false
    #endif
  }

  init() {
    URLCache.shared = URLCache(memoryCapacity: 32 * 1024 * 1024, diskCapacity: 256 * 1024 * 1024)
    if !Self.showingCatalog { Analytics.start() }
    CrashReporting.start()
    NavigationBarTypography.install()
  }

  var body: some Scene {
    WindowGroup {
      #if DEBUG
      if Self.showingCatalog {
        DesignCatalog().environment(\.copy, copy)
      } else {
        product
      }
      #else
      product
      #endif
    }
  }

  private var product: some View {
    RootView()
      .modifier(PaletteEnvironment())
      .modifier(SpotlightSync())
      .environment(pushDevice)
      .modifier(PushRegistrationView(device: pushDevice))
      .environment(backend)
      .environment(\.copy, copy)
      .task {
        await backend.start()
        await DebugLaunch.signIn(backend)
      }
      .onChange(of: scenePhase) { _, phase in
        if phase == .active || phase == .background { Analytics.active(phase == .active) }
        if phase == .active { Task { await backend.start() } }
      }
  }
}

extension EnvironmentValues {
  @Entry var copy = Copy()
}
