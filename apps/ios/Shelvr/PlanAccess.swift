import ShelvrKit
import SwiftUI

@Observable
final class PlanAccess {
  nonisolated struct Allowance: Decodable { let open: Bool; let limit, left: Int }
  nonisolated struct SavingRoom: Equatable { let pro: Bool; let freeSaves: Int }
  private(set) var plan: ServerPlan?
  private(set) var allowance: Allowance?
  private(set) var receivedAllowance = false
  private var confirmedAllowance = false
  private(set) var failed = false
  var retry = 0
  private var account: String?

  private(set) var pro = false
  private(set) var confirmed = false
  var checkingPro: Bool { loading || (!pro && !confirmed) }
  var loading: Bool { failed || plan == nil || (!pro && !receivedAllowance && confirmed) }
  var locked: Bool { !loading && !pro && allowance == nil && confirmed }
  var restrictsPersonalAccess: Bool { loading || locked }
  var savingRoom: SavingRoom? {
    guard confirmed, pro || confirmedAllowance else { return nil }
    let left = allowance.map { $0.open ? $0.left : 0 } ?? 0
    return SavingRoom(pro: pro, freeSaves: left)
  }

  func readPlan(_ backend: Backend) async {
    plan = nil; pro = false; confirmed = false; receivedAllowance = false; confirmedAllowance = false; failed = false
    account = backend.userID
    do {
      for try await fetched in backend.fetchedQuery("subscriptions:getEntitlement", as: ServerPlan.self) {
        try Task.checkCancellation()
        let row = fetched.value
        plan = row
        pro = row.entitled
        confirmed = !fetched.cached
        guard confirmed else { continue }
        if let event = PaywallFunnel.shared.observe(account: backend.userID, status: row.entitled ? row.status : nil) {
          Analytics.capture("entitlement_activated", event)
        }
      }
    } catch { if !Task.isCancelled { failed = true } }
  }

  func expire(at milliseconds: Double) async {
    let remaining = milliseconds / 1000 - Date.now.timeIntervalSince1970
    if remaining > 0 { try? await Task.sleep(for: .seconds(remaining)) }
    guard !Task.isCancelled, plan?.expiresAt == milliseconds else { return }
    pro = plan?.entitled ?? false
    if let event = PaywallFunnel.shared.observe(account: account, status: pro ? plan?.status : nil) {
      Analytics.capture("entitlement_activated", event)
    }
  }

  func readAllowance(_ backend: Backend) async {
    let reading = retry
    receivedAllowance = false; confirmedAllowance = false
    guard plan != nil, !pro else { return }
    do {
      for try await fetched in backend.fetchedQuery("freeSaves:getFreeSaves", as: Allowance?.self) {
        try Task.checkCancellation()
        guard reading == retry, plan != nil, !pro else { return }
        allowance = fetched.value; receivedAllowance = true; confirmedAllowance = !fetched.cached
      }
    } catch { if !Task.isCancelled { failed = true } }
  }
}

struct ProActionGateView: View {
  let placement: String
  @Environment(\.copy) private var copy
  @Environment(\.dismiss) private var dismiss
  @Environment(PlanAccess.self) private var access
  @State private var billing: BillingDestination?
  @State private var offered = false
  @State private var purchased = false

  var body: some View {
    ProgressView(purchased ? copy("pro.checking") : "")
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .sheet(item: $billing, onDismiss: { if !purchased && !access.pro { dismiss() } }) { destination in
        BillingSheet(destination: destination, placement: placement, confirmed: { purchased = true; billing = nil })
      }
      .task {
        guard !offered else { return }
        offered = true
        billing = .paywall
      }
  }
}

struct PlanGateView: View {
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(PlanAccess.self) private var access
  @State private var sheet: BillingDestination?
  var body: some View {
    VStack(spacing: 16) {
      Text(copy("planGate.title")).font(.largeTitle.bold())
      Text(copy("planGate.body")).foregroundStyle(.secondary)
      Button(copy("planGate.seePlans")) { sheet = .paywall }.buttonStyle(ShelvrPrimaryStyle(compact: true, fills: false))
      Button(copy("pro.restore")) { sheet = .restore }
      if let route = AppLink("/shared-lists") { NavigationLink(copy("sharedLists.title"), value: route) }
      if let route = AppLink("/shared-trip-links") { NavigationLink(copy("tripShare.manage"), value: route) }
      if let route = AppLink("/profile") { NavigationLink(copy("navigation.profile"), value: route) }
    }
    .padding(24)
    .sheet(item: $sheet) { BillingSheet(destination: $0, placement: "plan_gate", confirmed: { access.retry += 1 }) }
  }
}
