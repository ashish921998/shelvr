import ShelvrKit
import SwiftUI

struct PasteLinkView: View {
  let didSave: (String) -> Void
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.colorScheme) private var scheme
  @State private var input = ""
  @State private var pending: PastedLink?
  @State private var presented = false
  @State private var formSession = 0
  @State private var billing: BillingDestination?
  @State private var resumeSave = false
  @State private var saving = false
  @State private var errorMessage: String?
  @FocusState private var focused: Bool

  var body: some View {
    PaletteForm {
      Section {
        TextField(copy("capture.linkPlaceholder"), text: $input)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
          .keyboardType(.URL)
          .focused($focused)
          .onSubmit(save)
          .disabled(saving)
        let session = formSession
        PasteButton(payloadType: String.self) { @Sendable strings in
          Task { @MainActor in
            guard presented, formSession == session, !saving, billing == nil, !resumeSave,
              let text = strings.first else { return }
            input = text
            save()
          }
        }.disabled(saving)
      } footer: {
        Text(copy("capture.linkHint"))
      }
      if let errorMessage { Text(errorMessage).foregroundStyle(danger) }
    }
    .navigationTitle(copy("capture.articleTitle"))
    .toolbar {
      if saving { ProgressView() }
      else {
        Button(copy("common.save"), action: save)
          .disabled(input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      }
    }
    .sheet(item: $billing, onDismiss: {
      if resumeSave { resumeSave = false; save() }
    }) { destination in
      BillingSheet(destination: destination, placement: "add", confirmed: { resumeSave = true })
    }
    .onAppear { formSession += 1; presented = true; focused = true }
    .onDisappear { presented = false }
  }

  private func save() {
    guard !saving, let owner = backend.userID else { return }
    guard let link = PastedLink(input, retrying: pending) else {
      errorMessage = copy("errors.notALink")
      return
    }
    let generation = backend.sessionGeneration
    func ownsSaveSession() -> Bool {
      !Task.isCancelled && backend.userID == owner && backend.sessionGeneration == generation
    }
    let properties = ["save_source": "manual_link", "save_kind": "link", "operation_id": link.operationID]
    Analytics.capture("save_attempt_started", properties, distinctId: owner)
    let analyticsSessionID = Analytics.sessionID
    let sessionProperties = analyticsSessionID.map { ["$session_id": $0] } ?? [:]
    pending = link
    saving = true
    errorMessage = nil
    Task {
      defer { saving = false }
      do {
        let id = try await backend.saveLink(link.url, operationID: link.operationID, source: .manualLink,
          analyticsSessionID: analyticsSessionID) {
          guard ownsSaveSession() else { throw CancellationError() }
        }
        guard ownsSaveSession() else { return }
        Analytics.capture("article_saved", sessionProperties, distinctId: owner)
        if let resumed = PaywallFunnel.shared.resume("add") { Analytics.capture("paywall_blocked_action_resumed", resumed) }
        if presented {
          UINotificationFeedbackGenerator().notificationOccurred(.success)
          focused = false
          didSave(id)
        }
      } catch {
        guard ownsSaveSession() else { return }
        var failure = properties
        failure["$session_id"] = analyticsSessionID
        failure["stage"] = SaveFailure(error) == .proRequired ? "pro_required" : "other"
        Analytics.capture("save_failed", failure, distinctId: owner)
        guard presented else { return }
        if SaveFailure(error) == .proRequired {
          errorMessage = copy("freePlan.leftBody")
          PaywallFunnel.shared.block("add")
          billing = .paywall
        } else { errorMessage = copy("errors.tryAgain") }
      }
    }
  }

  private var danger: Color {
    scheme == .dark ? Color(red: 0xE0 / 255, green: 0x7A / 255, blue: 0x58 / 255)
      : Color(red: 0xB7 / 255, green: 0x52 / 255, blue: 0x32 / 255)
  }
}
