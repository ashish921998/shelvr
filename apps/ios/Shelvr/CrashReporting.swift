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
      options.enableMetricKit = true
      options.enableAppHangTracking = false
      options.tracePropagationTargets = []
      options.beforeBreadcrumb = { breadcrumb in
        breadcrumb.setData(value: nil, key: "title")
        return breadcrumb
      }
      #if DEBUG
      options.tracesSampleRate = 1.0
      #else
      options.tracesSampleRate = 0.1
      #endif
    }
  }

  static func failure(_ event: String, reason: String? = nil) {
    SentrySDK.capture(message: event) { scope in
      scope.setFingerprint([event])
      scope.setTag(value: event, key: "error_event")
      if let reason { scope.setTag(value: reason, key: "failure_reason") }
    }
  }
}
