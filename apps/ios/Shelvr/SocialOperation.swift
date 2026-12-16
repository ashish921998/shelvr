import ShelvrKit
import SwiftUI

@Observable
final class SocialOperation {
  let placement: String
  var billing: BillingDestination?
  var failed = false
  private(set) var busy = false
  private var resume: (@MainActor () async throws -> Void)?
  private var blockedHere = false
  private var task: Task<Void, Never>?
  private var generation = 0

  init(placement: String = "pro_gate") { self.placement = placement }

  func run(_ action: @escaping @MainActor () async throws -> Void, allowPurchase: Bool = true) {
    guard !busy, billing == nil else { return }
    busy = true
    generation += 1
    let mine = generation
    task = Task {
      defer { if generation == mine { busy = false } }
      do {
        try await action()
        if blockedHere, let event = PaywallFunnel.shared.resume(placement) {
          blockedHere = false
          Analytics.capture("paywall_blocked_action_resumed", event)
        }
      } catch {
        guard generation == mine else { return }
        if allowPurchase && SaveFailure(error) == .proRequired {
          PaywallFunnel.shared.block(placement)
          resume = action
          blockedHere = true
          billing = .paywall
        } else { failed = true }
      }
    }
  }

  func askToPurchase(then action: (@MainActor () async throws -> Void)? = nil) {
    resume = action
    billing = .paywall
  }

  func confirmed() {
    let next = resume
    resume = nil
    billing = nil
    if let next { run(next, allowPurchase: false) }
  }

  func dismissed() { resume = nil }

  func cancel() {
    generation += 1
    task?.cancel()
    busy = false
  }
}

extension View {
  func socialOperation(_ operation: SocialOperation, failure: String, close: String) -> some View {
    @Bindable var operation = operation
    return sheet(item: $operation.billing, onDismiss: { operation.dismissed() }) { destination in
      BillingSheet(destination: destination, placement: operation.placement, confirmed: { operation.confirmed() })
    }
    .alert(failure, isPresented: $operation.failed) { Button(close) {} }
  }
}
