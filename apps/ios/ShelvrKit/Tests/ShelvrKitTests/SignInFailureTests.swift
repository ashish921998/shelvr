import Foundation
import Testing

@testable import ShelvrInbox
@testable import ShelvrKit

#if canImport(AuthenticationServices)
  import AuthenticationServices
#endif

struct SignInFailureTests {
  private let domain = AppleSignInFailure.errorDomain

  @Test func aCancelIsNotAFailure() {
    #expect(AppleSignInFailure(domain: domain, code: 1001, elapsed: 0.01) == nil)
    #expect(AppleSignInFailure(domain: domain, code: 1001, elapsed: 30) == nil)
  }

  @Test func anInstantUnknownErrorMeansAppleIsUnavailableOnThisPhone() throws {
    let failure = try #require(AppleSignInFailure(domain: domain, code: 1000, elapsed: 0.015))
    #expect(failure.reason == .unavailable)
    #expect(failure.immediate)
    #expect(failure.messageKey == "account.appleUnavailable")
  }

  @Test func anUnknownErrorAfterTheSettingsAlertIsStillUnavailableButNotInstant() throws {
    let failure = try #require(AppleSignInFailure(domain: domain, code: 1000, elapsed: 5.4))
    #expect(failure.reason == .unavailable)
    #expect(!failure.immediate)
    #expect(failure.messageKey == "account.appleUnavailable")
  }

  @Test func otherCodesAndDomainsArePlainFailures() throws {
    #expect(try #require(AppleSignInFailure(domain: domain, code: 1005, elapsed: 0.01)).reason == .notInteractive)
    #expect(try #require(AppleSignInFailure(domain: domain, code: 1004, elapsed: 0.01)).reason == .refused)
    #expect(try #require(AppleSignInFailure(domain: NSURLErrorDomain, code: 1001, elapsed: 0.01)).reason == .refused)
    #expect(try #require(AppleSignInFailure(domain: NSURLErrorDomain, code: 1000, elapsed: 0.01)).reason == .refused)
  }

  @Test func analyticsCarryTheErrorCode() throws {
    let failure = try #require(AppleSignInFailure(domain: domain, code: 1000, elapsed: 0.02))
    let fields = failure.analytics
    #expect(fields["native_error_domain"] as? String == domain)
    #expect(fields["native_error_code"] as? Int == 1000)
    #expect(fields["failure_reason"] as? String == "unavailable")
    #expect(fields["immediate"] as? Bool == true)
  }

  @Test func everyMessageIsInEveryCatalog() throws {
    let keys = [1000, 1004].compactMap { AppleSignInFailure(domain: domain, code: $0, elapsed: 0.01)?.messageKey }
    #expect(Set(keys) == ["account.appleUnavailable", "account.appleFailed"])
    for locale in Copy.supportedLocales {
      let url = CopyTests.locales.appending(path: "\(locale).json")
      let catalog = try #require(try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
      for key in keys { #expect(catalog[key] is String, "\(locale) is missing \(key)") }
    }
  }

  @Test func instantFailuresInARowWaitLongerEachTime() {
    var policy = SignInRetryPolicy()
    let waits = (0..<8).map { _ in policy.recordFailure(immediate: true) }
    #expect(waits == [.zero, .seconds(2), .seconds(4), .seconds(8), .seconds(16), .seconds(30), .seconds(30), .seconds(30)])
  }

  @Test func aFailureAfterTheSheetShowedStartsOver() {
    var policy = SignInRetryPolicy()
    _ = policy.recordFailure(immediate: true)
    _ = policy.recordFailure(immediate: true)
    #expect(policy.recordFailure(immediate: false) == .zero)
    #expect(policy.recordFailure(immediate: true) == .zero)
    #expect(policy.recordFailure(immediate: true) == .seconds(2))
  }

  @Test func resetClearsTheWait() {
    var policy = SignInRetryPolicy()
    for _ in 0..<5 { _ = policy.recordFailure(immediate: true) }
    policy.reset()
    #expect(policy.recordFailure(immediate: true) == .zero)
  }

  @Test func exchangeFailuresAreSortedWithoutTheirMessage() {
    #expect(SignInFailureCategory.of(URLError(.notConnectedToInternet)) == "network")
    #expect(SignInFailureCategory.of(AuthSessionError.signInRefused) == "refused")
    #expect(SignInFailureCategory.of(AuthSessionError.sessionStorageUnavailable) == "storage")
    #expect(SignInFailureCategory.of(ConvexCallError.server("nope")) == "server")
    #expect(SignInFailureCategory.of(CancellationError()) == "other")
  }

  #if canImport(AuthenticationServices)
    @Test func theCodesMatchAuthenticationServices() {
      #expect(ASAuthorizationError.errorDomain == AppleSignInFailure.errorDomain)
      #expect(ASAuthorizationError.Code.unknown.rawValue == AppleSignInFailure.unknownCode)
      #expect(ASAuthorizationError.Code.canceled.rawValue == AppleSignInFailure.canceledCode)
      #expect(ASAuthorizationError.Code.notInteractive.rawValue == AppleSignInFailure.notInteractiveCode)
    }
  #endif
}
