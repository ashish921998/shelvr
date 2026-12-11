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
    URLCache.shared = URLCache(memoryCapacity: 32 * 1024 * 1024, diskCapacity: 256 * 1024 * 1024)
    Analytics.start()
    NavigationBarTypography.install()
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

extension EnvironmentValues {
  @Entry var copy = Copy()
}
