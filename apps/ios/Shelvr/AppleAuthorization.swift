import AuthenticationServices
import ShelvrKit
import UIKit

nonisolated enum AppleAuthorizationOutcome: Sendable {
  case authorized(SignInCredential?)
  case failed(domain: String, code: Int)

  init(_ result: Result<ASAuthorization, any Error>, nonce: AppleNonce) {
    switch result {
    case let .success(authorization):
      guard let apple = authorization.credential as? ASAuthorizationAppleIDCredential else {
        self = .authorized(nil)
        return
      }
      self = .authorized(
        .apple(
          identityToken: apple.identityToken, nonce: nonce.raw, fullName: apple.fullName,
          authorizationCode: apple.authorizationCode))
    case let .failure(error):
      let error = error as NSError
      self = .failed(domain: error.domain, code: error.code)
    }
  }
}

@MainActor
final class AppleAuthorization: NSObject, nonisolated ASAuthorizationControllerDelegate,
  nonisolated ASAuthorizationControllerPresentationContextProviding
{
  private static var running: AppleAuthorization?
  private let controller: ASAuthorizationController
  private nonisolated let nonce: AppleNonce
  private var completion: ((AppleAuthorizationOutcome) -> Void)?

  private init(nonce: AppleNonce, completion: @escaping (AppleAuthorizationOutcome) -> Void) {
    let request = ASAuthorizationAppleIDProvider().createRequest()
    Self.configure(request, nonce: nonce)
    controller = ASAuthorizationController(authorizationRequests: [request])
    self.nonce = nonce
    self.completion = completion
    super.init()
    controller.delegate = self
    controller.presentationContextProvider = self
  }

  static func configure(_ request: ASAuthorizationAppleIDRequest, nonce: AppleNonce) {
    request.requestedScopes = [.fullName, .email]
    request.nonce = nonce.hashed
  }

  static func start(nonce: AppleNonce, completion: @escaping (AppleAuthorizationOutcome) -> Void) {
    running?.finish(.failed(domain: ASAuthorizationError.errorDomain, code: ASAuthorizationError.Code.canceled.rawValue))
    let attempt = AppleAuthorization(nonce: nonce, completion: completion)
    running = attempt
    attempt.controller.performRequests()
  }

  private func finish(_ outcome: AppleAuthorizationOutcome) {
    guard let completion else { return }
    self.completion = nil
    if Self.running === self { Self.running = nil }
    completion(outcome)
  }

  nonisolated func authorizationController(
    controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization
  ) {
    let outcome = AppleAuthorizationOutcome(.success(authorization), nonce: nonce)
    Task { @MainActor in self.finish(outcome) }
  }

  nonisolated func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: any Error) {
    let outcome = AppleAuthorizationOutcome(.failure(error), nonce: nonce)
    Task { @MainActor in self.finish(outcome) }
  }

  nonisolated func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
    MainActor.assumeIsolated {
      let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
      return windows.first(where: \.isKeyWindow) ?? windows.first ?? ASPresentationAnchor()
    }
  }
}
