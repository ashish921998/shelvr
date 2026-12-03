import GoogleSignIn
import ShelvrKit
import UIKit

enum GoogleNativeSignInError: Error { case noPresenter, noToken }

@MainActor
enum GoogleNativeSignIn {
  static var clientID: String? {
    guard let id = Bundle.main.object(forInfoDictionaryKey: "GIDClientID") as? String, !id.isEmpty else { return nil }
    let types = Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]] ?? []
    let schemes = types.flatMap { $0["CFBundleURLSchemes"] as? [String] ?? [] }
    return schemes.contains(id.split(separator: ".").reversed().joined(separator: ".")) ? id : nil
  }

  static func credential(clientID: String, nonce: AppleNonce) async throws -> SignInCredential? {
    guard let presenter = topViewController() else { throw GoogleNativeSignInError.noPresenter }
    GIDSignIn.sharedInstance.configuration = GIDConfiguration(clientID: clientID)
    defer { GIDSignIn.sharedInstance.signOut() }
    do {
      let result = try await GIDSignIn.sharedInstance.signIn(
        withPresenting: presenter, hint: nil, additionalScopes: nil, nonce: nonce.hashed)
      guard let token = result.user.idToken?.tokenString else { throw GoogleNativeSignInError.noToken }
      return .googleIDToken(idToken: token, nonce: nonce.raw)
    } catch let error as NSError where error.domain == kGIDSignInErrorDomain && error.code == GIDSignInError.canceled.rawValue {
      return nil
    }
  }

  private static func topViewController() -> UIViewController? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    var top = scenes.flatMap(\.windows).first(where: \.isKeyWindow)?.rootViewController
    while let presented = top?.presentedViewController { top = presented }
    return top
  }
}
