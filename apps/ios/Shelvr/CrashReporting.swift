import Foundation
import Sentry
import ShelvrKit

@MainActor
enum CrashReporting {
  static func start() {
    guard let dsn = Bundle.main.object(forInfoDictionaryKey: "ShelvrSentryDSN") as? String, !dsn.isEmpty else { return }
    SentrySDK.start { options in
      options.dsn = dsn
      options.environment = AppEnvironment.current.variant == .production ? "production" : "development"
      options.sendDefaultPii = false
      options.enableNetworkTracking = false
      options.enableNetworkBreadcrumbs = false
      options.enableCaptureFailedRequests = false
      options.enableFileIOTracing = false
      options.tracePropagationTargets = []
      #if DEBUG
      options.tracesSampleRate = 1.0
      #else
      options.tracesSampleRate = 0.1
      #endif
    }
  }
}
