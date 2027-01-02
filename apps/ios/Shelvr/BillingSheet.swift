import RevenueCat
import RevenueCatUI
import ShelvrKit
import SwiftUI

enum BillingDestination: String, Identifiable {
  case paywall, manage, restore
  var id: Self { self }
}

@MainActor
enum BillingIdentity {
  private static var currentLogin: Task<Void, Error>?

  static func welcomeUser(environment: AppEnvironment) throws -> String {
    guard currentLogin == nil, WelcomeHandoff.canSelectBillingAccount(nil) else { throw BillingFailure.unavailable }
    try configure(environment: environment, userID: nil)
    guard Purchases.shared.isAnonymous else { throw BillingFailure.unavailable }
    return Purchases.shared.appUserID
  }

  static func select(_ id: String, environment: AppEnvironment, linking: Bool = false) async throws {
    let previous = currentLogin
    let login = Task {
      _ = await previous?.result
      try Task.checkCancellation()
      guard WelcomeHandoff.canSelectBillingAccount(id) else { throw BillingFailure.unavailable }
      try configure(environment: environment, userID: linking ? nil : id)
      if Purchases.shared.appUserID != id { _ = try await Purchases.shared.logIn(id) }
    }
    currentLogin = login
    defer { if currentLogin == login { currentLogin = nil } }
    try await login.value
  }

  private static func configure(environment: AppEnvironment, userID: String?) throws {
    guard let key = Bundle.main.object(forInfoDictionaryKey: "ShelvrRevenueCatKey") as? String,
      key.hasPrefix(environment.variant == .development ? "test_" : "appl_")
    else { throw BillingFailure.unavailable }
    guard !Purchases.isConfigured else { return }
    #if DEBUG
    if DebugLaunch.resetsAppData {
      let configuration = RevenueCat.Configuration.builder(withAPIKey: key)
        .with(appUserID: userID)
        .with(userDefaults: .standard)
        .build()
      Purchases.configure(with: configuration)
      return
    }
    #endif
    Purchases.configure(withAPIKey: key, appUserID: userID)
  }
}

private enum BillingFailure: Error { case unavailable }

struct BillingSheet: View {
  let destination: BillingDestination
  var recoveringWelcome = false
  var beforeSignIn = false
  var welcomeProduct: (String) -> Void = { _ in }
  var placement = "pro_gate"
  var goalVariables: [String: String] = [:]
  var availabilityChanged: (Bool) -> Void = { _ in }
  var confirmed: () -> Void = {}
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.dismiss) private var dismiss
  @State private var session: UUID?
  @State private var userID: String?
  @State private var offer: PaywallOffer?
  @State private var failed = false
  @State private var attempt = 0
  @State private var noPurchase = false
  @State private var transacting = false
  @State private var confirmation = BillingConfirmation()
  @State private var paywall: PaywallAttempt?
  @State private var welcomeLoad: WelcomeLoad?

  private struct WelcomeLoad: Equatable {
    let attemptID: String
    let generation: UUID
  }

  var body: some View {
    #if DEBUG
    if beforeSignIn && destination == .paywall && DebugLaunch.localWelcomeOffer {
      Button(copy("common.close")) { dismiss() }
        .accessibilityIdentifier("e2e.welcomeOffer.close")
    } else {
      billingContent
    }
    #else
    billingContent
    #endif
  }

  private var billingContent: some View {
    Group {
      if noPurchase && destination == .restore {
        ContentUnavailableView(copy("pro.notFoundTitle"), systemImage: "creditcard",
          description: Text(copy("pro.notFoundBody", ["store": "App Store"])))
      } else if failed || confirmation.state == .failed {
        ContentUnavailableView {
          Label(copy(destination == .restore ? "pro.restoreFailed" : "pro.loadFailed"), systemImage: "exclamationmark.circle")
        } actions: {
          Button(copy("common.retry")) {
            if confirmation.state == .failed { sync() } else { attempt += 1 }
          }
        }
      } else if confirmation.state == .syncing {
        ProgressView(copy("pro.checking"))
      } else if userID != nil, destination == .manage {
        CustomerCenterView()
          .onCustomerCenterRestoreCompleted { info in finish(info, restored: true) }
      } else if let offer, userID != nil {
        PaywallView(offering: offer.offering, displayCloseButton: true)
          .customPaywallVariables(offer.variables.merging(goalVariables.mapValues(CustomVariableValue.string)) { $1 })
          .onRequestedDismissal { if !transacting && confirmation.state != .syncing { dismiss() } }
          .onPurchaseStarted { _ in transacting = true }
          .onPurchaseFailure { _ in transacting = false }
          .onPurchaseCancelled { transacting = false }
          .onRestoreStarted { transacting = true }
          .onRestoreFailure { _ in transacting = false }
          .onPurchaseCompleted { info in
            transacting = false
            finish(info, restored: false)
          }
          .onRestoreCompleted { info in
            transacting = false
            if info.entitlements.active[proKey] == nil {
              noPurchase = true
            } else {
              finish(info, restored: true)
            }
          }
          .alert(copy("pro.notFoundTitle"), isPresented: $noPurchase) {
            Button(copy("common.done"), role: .cancel) {}
          } message: {
            Text(copy("pro.notFoundBody", ["store": "App Store"]))
          }
      } else if beforeSignIn {
        ProgressView().accessibilityIdentifier("welcomeOffer.loading")
      } else {
        ProgressView()
      }
    }
    .scrollContentBackground(.visible)
    .interactiveDismissDisabled(transacting || confirmation.state == .syncing)
    .onDisappear {
      welcomeLoad = nil
      capture(paywall?.finish(.cancelled) ?? [])
    }
    .task(id: welcomeLoad) { [load = welcomeLoad] in
      guard let load else { return }
      do { try await Task.sleep(for: .seconds(10)) } catch { return }
      guard !Task.isCancelled, welcomeLoad == load, backend.sessionGeneration == load.generation,
        backend.status == .signedOut, paywall?.id == load.attemptID, userID == nil
      else { return }
      failLoad("load_timeout")
    }
    .task(id: attempt) {
      let generation = backend.sessionGeneration
      failed = false
      availabilityChanged(true)
      if destination == .paywall {
        let next = PaywallAttempt(placement: attempt == 0 ? placement : "retry")
        paywall = next
        if beforeSignIn { welcomeLoad = WelcomeLoad(attemptID: next.id, generation: generation) }
        Analytics.capture("paywall_requested", next.requested)
      }
      let load = welcomeLoad
      var reason = "identity_not_ready"
      do {
        let id: String
        if beforeSignIn {
          guard destination == .paywall, backend.status == .signedOut else { return }
          #if DEBUG
          if DebugLaunch.stalledWelcomeOffer { try await Task.sleep(for: .seconds(60)) }
          #endif
          guard !Task.isCancelled, welcomeLoad == load, backend.sessionGeneration == generation else { return }
          id = try BillingIdentity.welcomeUser(environment: backend.environment)
        } else {
          guard let account = backend.userID else { throw BillingFailure.unavailable }
          try await BillingIdentity.select(account, environment: backend.environment)
          id = account
        }
        try Task.checkCancellation()
        guard backend.sessionGeneration == generation, Purchases.shared.appUserID == id else { return }
        if beforeSignIn {
          let info = try await Purchases.shared.customerInfo(fetchPolicy: .fetchCurrent)
          try Task.checkCancellation()
          guard welcomeLoad == load, backend.sessionGeneration == generation, Purchases.shared.appUserID == id else { return }
          if let entitlement = info.entitlements.active[proKey] {
            welcomeLoad = nil
            welcomeProduct(entitlement.productIdentifier)
            confirmed()
            dismiss()
            return
          }
        }
        if destination == .paywall {
          reason = "sdk_unavailable"
          guard let current = try await PaywallOffer.load(copy: copy) else { throw BillingFailure.unavailable }
          guard !Task.isCancelled, welcomeLoad == load, backend.sessionGeneration == generation,
            Purchases.shared.appUserID == id else { return }
          welcomeLoad = nil
          offer = current
        }
        session = generation
        userID = id
        if destination == .paywall, let offer,
          let started = paywall?.present(offeringID: offer.offering.identifier, trialEligible: offer.trialEligible) {
          Analytics.capture("paywall_presentation_started", started)
        }
        if destination == .restore {
          let info = try await Purchases.shared.restorePurchases()
          try Task.checkCancellation()
          guard backend.sessionGeneration == generation, Purchases.shared.appUserID == id else { return }
          let matched = WelcomeHandoff.hasPurchasedProduct(account: id, active: info.activeSubscriptions)
          if info.entitlements.active[proKey] == nil || (recoveringWelcome && !matched) { noPurchase = true } else {
            if let event = PaywallFunnel.shared.recordAccess(.restore, unlessActive: true) { Analytics.capture("entitlement_activated", event) }
            sync()
          }
        }
      } catch {
        guard !Task.isCancelled, welcomeLoad == load, backend.sessionGeneration == generation else { return }
        failLoad(reason)
      }
    }
  }

  private func failLoad(_ reason: String) {
    welcomeLoad = nil
    failed = true
    availabilityChanged(false)
    if let event = paywall?.failed(reason) { Analytics.capture("paywall_failed", event) }
  }

  private var proKey: String { backend.environment.variant == .production ? "Shelvr Pro" : "shelvr_pro" }

  private func finish(_ info: CustomerInfo, restored: Bool) {
    guard session == backend.sessionGeneration, Purchases.shared.appUserID == userID,
      let entitlement = info.entitlements.active[proKey] else { return }
    if destination == .paywall {
      capture(paywall?.finish(restored ? .restored : .purchased, productID: entitlement.productIdentifier) ?? [])
      if let event = PaywallFunnel.shared.recordAccess(restored ? .restore : .purchase) { Analytics.capture("entitlement_activated", event) }
    }
    if beforeSignIn {
      welcomeProduct(entitlement.productIdentifier)
      confirmed()
      dismiss()
    } else { sync() }
  }

  private func capture(_ events: [(String, [String: Any])]) {
    for (event, properties) in events { Analytics.capture(event, properties) }
  }

  private func sync() {
    guard let session, let userID else { return }
    let expected = BillingAccount(session: session, userID: userID)
    confirmation.sync(for: expected, current: {
      guard backend.status == .signedIn, Purchases.isConfigured else { return nil }
      return BillingAccount(session: backend.sessionGeneration, userID: Purchases.shared.appUserID)
    }, synchronize: {
      try await backend.client.action("subscriptions:syncPurchase")
    }, confirmed: {
      confirmed()
      dismiss()
    })
  }
}

struct WelcomePurchaseSync: View {
  let account: String
  let complete: () -> Void
  let postpone: () -> Void
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @State private var attempt = 0
  @State private var failed = false
  @State private var restore = false
  @State private var linked = false

  var body: some View {
    Group {
      if failed {
        ContentUnavailableView {
          Label(copy("pro.loadFailed"), systemImage: "exclamationmark.circle")
        } actions: {
          Button(copy("common.retry")) { attempt += 1 }
          if linked {
            Button(copy("pro.restore")) { restore = true }
          }
          Button(copy("common.notNow")) { if linked { complete() } else { postpone() } }
        }
      } else { ProgressView(copy("pro.checking")) }
    }
    .sheet(isPresented: $restore) {
      BillingSheet(destination: .restore, recoveringWelcome: true, confirmed: complete)
    }
    .task(id: attempt) {
      let session = backend.sessionGeneration
      failed = false
      do {
        guard backend.userID == account else { return }
        try await BillingIdentity.select(account, environment: backend.environment, linking: true)
        try Task.checkCancellation()
        guard backend.sessionGeneration == session, backend.userID == account,
          Purchases.shared.appUserID == account else { return }
        WelcomeHandoff.didLinkPurchase(to: account)
        linked = true
        let info = try await Purchases.shared.customerInfo(fetchPolicy: .fetchCurrent)
        try Task.checkCancellation()
        guard backend.sessionGeneration == session, backend.userID == account,
          Purchases.shared.appUserID == account else { return }
        guard WelcomeHandoff.hasPurchasedProduct(account: account, active: info.activeSubscriptions) else {
          failed = true
          return
        }
        let active: Bool = try await backend.client.action("subscriptions:syncPurchase")
        try Task.checkCancellation()
        guard backend.sessionGeneration == session, backend.userID == account else { return }
        if active { complete() } else { failed = true }
      } catch { if !Task.isCancelled { failed = true } }
    }
  }
}
