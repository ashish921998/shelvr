import AuthenticationServices
import ShelvrKit
import SwiftUI

extension EnvironmentValues {
  @Entry var launchPhase = LaunchTimeline.Phase.finished
}

struct SignInLaunchTarget: PreferenceKey {
  var landscape: Anchor<CGRect>?
  var wordmark: Anchor<CGRect>?
  static let defaultValue = Self()

  static func reduce(value: inout Self, nextValue: () -> Self) {
    let next = nextValue()
    value.landscape = next.landscape ?? value.landscape
    value.wordmark = next.wordmark ?? value.wordmark
  }
}

struct SignInView: View {
  var back: (() -> Void)? = nil
  var welcome: WelcomeHandoff.Purpose? = nil
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.webAuthenticationSession) private var webAuthenticationSession
  @Environment(\.colorScheme) private var colorScheme
  @Environment(\.dynamicTypeSize) private var type
  @Environment(\.accessibilityReduceMotion) private var reduced
  @Environment(\.launchPhase) private var launchPhase
  @Environment(\.palette) private var palette
  @State private var nonce = AppleNonce()
  @State private var busy = false
  @State private var attemptID = ""
  @State private var stage = "request"
  @State private var browserBegan: Date?
  @State private var began = Date()
  @State private var provider = ""
  @State private var method = "native"
  @State private var problem: SignInProblem?
  @State private var retryPolicy = SignInRetryPolicy()
  @State private var retryAfter: Date?
  @State private var appleInFlight = false

  var body: some View {
    GeometryReader { proxy in
      let showsLandscape = !type.isAccessibilitySize && proxy.size.height > 540
      let extendsToTop = showsLandscape && back == nil
      let waiting = extendsToTop && launchPhase == .covering && !reduced
      ScrollView {
        VStack(spacing: 24) {
          if showsLandscape {
            SignInLandscape()
              .anchorPreference(key: SignInLaunchTarget.self, value: .bounds) {
                SignInLaunchTarget(landscape: extendsToTop ? $0 : nil)
              }
              .frame(minHeight: 180, maxHeight: 560)
              .padding(.horizontal, -ShelvrStyle.Space.focus)
          } else {
            Spacer(minLength: ShelvrStyle.Space.focus)
          }
          VStack(spacing: 12) {
            BrandLockup.row(palette: palette) {
              BrandLockup.wordmark
                .anchorPreference(key: SignInLaunchTarget.self, value: .bounds) {
                  SignInLaunchTarget(wordmark: extendsToTop ? $0 : nil)
                }
            }
            VStack(spacing: ShelvrStyle.Space.focus) {
              Text(copy("account.signInTitle"))
                .font(.body).foregroundStyle(palette.muted)
                .frame(maxWidth: 310)
                .multilineTextAlignment(.center)
                .signInEntrance(waiting, .copy)
              providerButtons(palette, waiting: waiting)
                .frame(maxWidth: 400)
              if back == nil {
                WelcomeInviteOffer(palette: palette)
                  .signInEntrance(waiting, .secondary)
              }
              Text(consent).font(.footnote)
                .foregroundStyle(palette.muted).multilineTextAlignment(.center).tint(palette.foreground)
                .signInEntrance(waiting, .copy)
            }
          }
          .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, ShelvrStyle.Space.focus).padding(.bottom, ShelvrStyle.Space.inset)
        .frame(maxWidth: .infinity, minHeight: proxy.size.height + (extendsToTop ? proxy.safeAreaInsets.top : 0))
      }
      .scrollBounceBehavior(.basedOnSize)
      .ignoresSafeArea(edges: extendsToTop ? .top : [])
    }
    .safeAreaInset(edge: .top, alignment: .leading, spacing: 0) {
      if let back {
        Button(action: back) {
          Image(systemName: "chevron.left").font(.system(size: 20))
            .frame(width: ShelvrStyle.hitTarget, height: ShelvrStyle.hitTarget)
        }.accessibilityLabel(copy("common.back")).padding(.leading, 8)
      }
    }
    .background(palette.background.ignoresSafeArea()).foregroundStyle(palette.foreground).disabled(busy)
  }

  private func providerButtons(_ palette: HomeChromePalette, waiting: Bool) -> some View {
    VStack(spacing: 12) {
      SignInWithAppleButton(.continue) { request in
        AppleAuthorization.configure(request, nonce: beginApple())
      } onCompletion: { result in
        finishApple(AppleAuthorizationOutcome(result, nonce: nonce))
      }
      .signInWithAppleButtonStyle(colorScheme == .dark ? .white : .black)
      .id(colorScheme)
      .frame(height: ShelvrStyle.compactPrimaryHeight).clipShape(Capsule())
      .disabled(retryAfter != nil || appleInFlight)
      .opacity(retryAfter != nil ? 0.5 : 1)
      .signInEntrance(waiting, .apple)
      Button {
        signIn(provider: "google") { try await googleSignIn() }
      } label: {
        HStack(spacing: ShelvrStyle.Space.row) {
          Image(decorative: "GoogleSignInMark")
          Text(copy("account.google"))
            .font(.system(.title3, design: .default, weight: .medium))
            .fontDesign(nil)
            .multilineTextAlignment(.center)
        }
        .padding(.horizontal, ShelvrStyle.Space.inset)
        .frame(maxWidth: .infinity, minHeight: ShelvrStyle.compactPrimaryHeight)
        .foregroundStyle(Color(white: 0.12))
        .background(.white, in: Capsule())
        .overlay { Capsule().strokeBorder(Color(white: 0.46)) }
        .contentShape(Capsule())
      }
      .buttonStyle(.plain)
      .signInEntrance(waiting, .google)
      #if DEBUG
        Button(action: anonymousSignIn) {
          Text(copy("account.anonymous")).font(.subheadline)
            .foregroundStyle(palette.muted).frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
        }.buttonStyle(.plain)
          .signInEntrance(waiting, .secondary)
      #endif
      if busy { ProgressView() }
      if let problem, !busy { problemMessage(problem) }
    }
    .task(id: retryAfter) {
      guard let retryAfter else { return }
      try? await Task.sleep(for: .seconds(max(0, retryAfter.timeIntervalSinceNow)))
      guard !Task.isCancelled, self.retryAfter == retryAfter else { return }
      self.retryAfter = nil
    }
  }

  private func problemMessage(_ problem: SignInProblem) -> some View {
    VStack(spacing: 0) {
      Text(copy(problem.messageKey))
        .font(.subheadline)
        .multilineTextAlignment(.center)
      Button(action: retry) {
        Text(copy("common.tryAgain")).font(.subheadline.bold())
          .foregroundStyle(palette.primaryText)
          .frame(minHeight: ShelvrStyle.hitTarget)
          .contentShape(Rectangle())
      }
      .disabled(retryWaits(problem))
      .opacity(retryWaits(problem) ? 0.5 : 1)
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("sign-in-problem")
  }

  private var consent: AttributedString {
    let terms = "\u{E000}", privacy = "\u{E001}"
    var text = AttributedString(copy("legal.consent", ["terms": terms, "privacy": privacy]))
    for (marker, key, url) in [
      (terms, "legal.termsShort", "https://tryshelvr.app/terms"),
      (privacy, "legal.privacy", "https://tryshelvr.app/privacy"),
    ] {
      guard let range = text.range(of: marker) else { continue }
      var link = AttributedString(copy(key))
      link.link = URL(string: url)
      link.underlineStyle = .single
      text.replaceSubrange(range, with: link)
    }
    return text
  }

  private func begin(_ provider: String, method: String = "native") {
    self.provider = provider; self.method = method; stage = "request"; browserBegan = nil; began = .now; attemptID = UUID().uuidString
    Analytics.capture("auth_started", authProperties)
  }

  private var authProperties: [String: Any] {
    ["provider": provider, "method": method,
      "surface": "sign_in_view", "auth_attempt_id": attemptID]
  }

  private func outcome(_ name: String, _ fields: [String: Any] = [:]) {
    guard !attemptID.isEmpty else { return }
    var properties = authProperties.merging(fields) { $1 }
    properties["elapsed_ms"] = max(0, Int(Date.now.timeIntervalSince(began) * 1000))
    Analytics.capture(name, properties)
    attemptID = ""
  }

  private func cancelled() {
    outcome("auth_cancelled", ["result": "cancel", "browser_ms": max(0, Int(Date.now.timeIntervalSince(browserBegan ?? began) * 1000))])
  }

  private func retryWaits(_ problem: SignInProblem) -> Bool {
    appleInFlight || (problem.provider == "apple" && retryAfter != nil)
  }

  private func beginApple() -> AppleNonce {
    begin("apple"); stage = "browser"; browserBegan = .now
    appleInFlight = true
    nonce = AppleNonce()
    return nonce
  }

  private func retry() {
    switch problem?.provider {
    case "apple":
      guard !appleInFlight else { return }
      AppleAuthorization.start(nonce: beginApple()) { finishApple($0) }
    case "google": signIn(provider: "google") { try await googleSignIn() }
    #if DEBUG
      case "anonymous": anonymousSignIn()
    #endif
    default: return
    }
  }

  #if DEBUG
  private func anonymousSignIn() {
    begin("anonymous")
    signIn(provider: "anonymous") { try await backend.signIn(.anonymous, welcome: welcome) }
  }
  #endif

  private func finishApple(_ result: AppleAuthorizationOutcome) {
    appleInFlight = false
    switch result {
    case let .authorized(credential):
      retryPolicy.reset()
      guard let credential else {
        problem = SignInProblem(messageKey: "account.signInNotFinished", provider: "apple")
        outcome("auth_failed", ["stage": "request"])
        return
      }
      stage = "exchange"
      signIn(provider: "apple") { try await backend.signIn(credential, welcome: welcome) }
    case let .failed(domain, code):
      let elapsed = Date.now.timeIntervalSince(browserBegan ?? began)
      guard let failure = AppleSignInFailure(domain: domain, code: code, elapsed: elapsed) else {
        problem = nil
        retryPolicy.reset()
        cancelled()
        return
      }
      let wait = retryPolicy.recordFailure(immediate: failure.immediate)
      retryAfter = wait == .zero ? nil : Date.now.addingTimeInterval(TimeInterval(wait.components.seconds))
      problem = SignInProblem(messageKey: failure.messageKey, provider: "apple")
      outcome("auth_failed", failure.analytics.merging(
        ["stage": "browser", "quick_failures": retryPolicy.quickFailures]) { $1 })
    }
  }

  private func signIn(provider: String, _ work: @escaping @MainActor () async throws -> Void) {
    busy = true
    problem = nil
    Task {
      defer { busy = false }
      do {
        try await work()
        if backend.status == .signedIn { outcome("auth_succeeded") }
        else if !attemptID.isEmpty { outcome("auth_failed", ["stage": stage]) }
      } catch {
        outcome("auth_failed", ["stage": stage, "error_category": SignInFailureCategory.of(error)])
        problem = SignInProblem(messageKey: "account.signInNotFinished", provider: provider)
      }
    }
  }

  private func googleSignIn() async throws {
    if let clientID = GoogleNativeSignIn.clientID {
      begin("google"); stage = "browser"; browserBegan = .now
      var nativeError: String?
      do {
        guard let credential = try await GoogleNativeSignIn.credential(clientID: clientID, nonce: AppleNonce()) else {
          cancelled(); return
        }
        stage = "exchange"
        try await backend.signIn(credential, welcome: welcome)
      } catch {
        nativeError = SignInFailureCategory.of(error)
      }
      if backend.status != .signedOut { return }
      var fields: [String: Any] = ["stage": stage]
      fields["error_category"] = nativeError
      outcome("auth_failed", fields)
    }
    begin("google", method: "web")
    guard let credential = try await googleCredential() else { cancelled(); return }
    stage = "exchange"
    try await backend.signIn(credential, welcome: welcome)
  }

  private func googleCredential() async throws -> SignInCredential? {
    let start = try await backend.startOAuth(provider: "google")
    stage = "browser"; browserBegan = .now
    let callback: URL
    do {
      callback = try await webAuthenticationSession.authenticate(
        using: start.url,
        callback: .customScheme(backend.environment.urlScheme),
        additionalHeaderFields: [:])
    } catch ASWebAuthenticationSessionError.canceledLogin {
      return nil
    }
    return try .oauthCode(provider: "google", callback: callback, start: start)
  }
}

private extension View {
  func signInEntrance(_ waiting: Bool, _ step: LaunchTimeline.Entrance) -> some View {
    modifier(SignInEntrance(progress: waiting ? 0 : 1))
      .animation(.easeOut(duration: LaunchTimeline.Entrance.duration).delay(step.delay), value: waiting)
  }
}

private struct SignInEntrance: ViewModifier, Animatable {
  var progress: CGFloat

  var animatableData: CGFloat {
    get { progress }
    set { progress = newValue }
  }

  func body(content: Content) -> some View {
    content
      .offset(y: ShelvrStyle.Space.focus * (1 - progress))
      .opacity(progress)
      .allowsHitTesting(progress > 0)
      .accessibilityHidden(progress == 0)
  }
}

private struct SignInProblem: Equatable {
  let messageKey: String
  let provider: String
}

extension ButtonStyle where Self == SignInButtonStyle {
  static var signIn: SignInButtonStyle { SignInButtonStyle() }
}

struct SignInButtonStyle: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.headline)
      .frame(maxWidth: .infinity, minHeight: 52)
      .background(Color(.foreground).opacity(0.08), in: .rect(cornerRadius: 12))
      .opacity(configuration.isPressed ? 0.7 : 1)
  }
}
