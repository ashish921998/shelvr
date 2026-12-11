import Foundation

public struct AppleSignInFailure: Sendable, Equatable {
  public enum Reason: String, Sendable {
    case unavailable
    case notInteractive = "not_interactive"
    case refused
  }

  public static let errorDomain = "com.apple.AuthenticationServices.AuthorizationError"
  static let unknownCode = 1000
  static let canceledCode = 1001
  static let notInteractiveCode = 1005
  static let quickFailure: TimeInterval = 1

  public let reason: Reason
  public let domain: String
  public let code: Int
  public let immediate: Bool

  public init?(domain: String, code: Int, elapsed: TimeInterval) {
    let authorization = domain == Self.errorDomain
    if authorization && code == Self.canceledCode { return nil }
    self.domain = domain
    self.code = code
    immediate = elapsed < Self.quickFailure
    reason =
      switch (authorization, code) {
      case (true, Self.unknownCode) where immediate: .unavailable
      case (true, Self.notInteractiveCode): .notInteractive
      default: .refused
      }
  }

  public var messageKey: String {
    reason == .unavailable ? "account.appleUnavailable" : "account.appleFailed"
  }

  public var analytics: [String: Any] {
    ["native_error_domain": domain, "native_error_code": code, "failure_reason": reason.rawValue, "immediate": immediate]
  }
}

public struct SignInRetryPolicy: Sendable, Equatable {
  public private(set) var quickFailures = 0
  static let longestWait = 30

  public init() {}

  public mutating func recordFailure(immediate: Bool) -> Duration {
    guard immediate else {
      quickFailures = 0
      return .zero
    }
    quickFailures += 1
    guard quickFailures > 1 else { return .zero }
    return .seconds(min(Self.longestWait, 1 << min(quickFailures - 1, 5)))
  }

  public mutating func reset() { quickFailures = 0 }
}

public enum SignInFailureCategory {
  public static func of(_ error: any Error) -> String {
    switch error {
    case is URLError: "network"
    case let auth as AuthSessionError where auth == .signInRefused: "refused"
    case let auth as AuthSessionError where auth == .sessionStorageUnavailable: "storage"
    case is ConvexCallError: "server"
    default: "other"
    }
  }
}
