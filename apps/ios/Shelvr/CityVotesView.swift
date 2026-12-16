import ShelvrKit
import SwiftUI

struct CityActionLabel: View {
  let title: String
  let symbol: String
  let palette: HomeChromePalette
  @Environment(\.isEnabled) private var enabled

  var body: some View {
    HStack(spacing: 8) {
      Image(systemName: symbol).foregroundStyle(palette.primaryText).accessibilityHidden(true)
      Text(title).bold().lineLimit(2).multilineTextAlignment(.center).minimumScaleFactor(0.9)
    }
    .frame(maxWidth: .infinity, minHeight: 50)
    .padding(.horizontal, 12)
    .pill(palette, radius: 25)
    .opacity(enabled ? 1 : 0.5)
  }
}

struct CityVotesView<Leading: View>: View {
  let city: String
  let pins: [CityPlace]
  let palette: HomeChromePalette
  @ViewBuilder let leading: Leading
  @Environment(Backend.self) private var backend
  @Environment(PlanAccess.self) private var access
  @Environment(\.copy) private var copy
  @State private var votes: CityVotes?
  @State private var loaded = false
  @State private var failed = false
  @State private var attempt = 0
  @State private var asking: VoteAsk?
  @State private var sending = false
  @State private var seen = false
  @State private var askGate = SocialOperation(placement: "plan_vote")

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 10) {
        leading
        if failed {
          Button { attempt += 1 } label: {
            CityActionLabel(title: copy("common.retry"), symbol: "arrow.clockwise", palette: palette)
          }
        } else {
          Button {
            guard access.pro else { askGate.askToPurchase(); return }
            let existing = openLink
            Analytics.capture("plan_ask_opened", ["has_link": existing != nil])
            let mapped = pins.filter { existing?.match($0, among: pins) != nil }
            asking = VoteAsk(picks: Set((mapped.isEmpty ? pins : mapped).prefix(5)))
          } label: {
            CityActionLabel(title: copy("plan.ask"), symbol: "person.2.fill", palette: palette)
          }
          .disabled(access.checkingPro || !loaded || pins.isEmpty)
        }
      }
      TimelineView(.periodic(from: .now, by: 60)) { context in
        if let votes {
          VStack(alignment: .leading, spacing: 8) {
            if votes.isOpen(at: context.date) && votes.voters == 0 { Text(copy("plan.noVotesYet")) }
            if !votes.isOpen(at: context.date) && votes.voters > 0 {
              Text(copy("plan.votingClosed", count: votes.voters))
            }
            ForEach(votes.places) { place in
              if votes.voters > 0 {
                HStack {
                  Text(place.name).foregroundStyle(palette.foreground)
                  Spacer()
                  Label(place.picks.formatted(), systemImage: "checkmark")
                  Label(place.passes.formatted(), systemImage: "xmark")
                }
              }
            }
          }
          .font(.subheadline.weight(.semibold))
          .foregroundStyle(palette.muted)
          .padding(.horizontal, 4)
        }
      }
    }
    .socialOperation(askGate, failure: copy("plan.askFailedTitle"), close: copy("common.close"))
    .sheet(item: $asking) { ask in
      AskVotesSheet(city: city, pins: pins, votes: $votes, busy: $sending, picks: ask.picks).paletteSheet()
    }
    .task(id: attempt) {
      failed = false
      do {
        for try await votes in backend.cityVotes(city) {
          self.votes = votes; loaded = true
          if !seen, let votes { seen = true; Analytics.capture("plan_votes_seen", ["voters": votes.voters, "open": votes.isOpen(at: .now)]) }
        }
      } catch { if !Task.isCancelled { failed = true } }
    }
  }

  private var openLink: CityVotes? { votes.flatMap { $0.isOpen(at: .now) ? $0 : nil } }
}

private struct VoteAsk: Identifiable {
  let id = UUID()
  let picks: Set<CityPlace>
}

private struct AskVotesSheet: View {
  let city: String
  let pins: [CityPlace]
  @Binding var votes: CityVotes?
  @Binding var busy: Bool
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.dismiss) private var dismiss
  @State private var selection: Set<CityPlace>
  @State private var share: URL?
  @State private var message = ""
  @State private var linkGate = SocialOperation(placement: "plan_vote")

  init(city: String, pins: [CityPlace], votes: Binding<CityVotes?>, busy: Binding<Bool>, picks: Set<CityPlace>) {
    self.city = city
    self.pins = pins
    _votes = votes
    _busy = busy
    _selection = State(initialValue: picks)
  }

  var body: some View {
    NavigationStack {
      PaletteForm {
        Section {
          ForEach(pins) { pin in
            Toggle(pin.name, isOn: Binding(
              get: { selection.contains(pin) },
              set: { on in
                if on && selection.count < 5 { selection.insert(pin) }
                if !on { selection.remove(pin) }
                share = nil
              }))
              .disabled(!selection.contains(pin) && selection.count >= 5)
          }
        } footer: { Text(copy("plan.askBody", ["limit": "5"])) }
        if let link = openLink, !link.sameSelection(chosen, among: pins) { Text(copy("plan.newLinkHint")) }
        if let share {
          ShareLink(item: share) { Label(copy("plan.shareLink"), systemImage: "square.and.arrow.up") }
        } else {
          Button(copy("plan.askSend")) { linkGate.run { try await prepare() } }
            .disabled(chosen.isEmpty || linkGate.busy)
        }
        if !message.isEmpty { Text(message) }
      }.disabled(busy)
      .sheetTitle(copy("plan.ask"))
      .toolbar { Button(copy("common.done")) { dismiss() } }
      .interactiveDismissDisabled(busy)
    }
    .socialOperation(linkGate, failure: copy("plan.askFailedTitle"), close: copy("common.close"))
  }

  private var chosen: [CityPlace] { pins.filter(selection.contains) }
  private var openLink: CityVotes? { votes.flatMap { $0.isOpen(at: .now) ? $0 : nil } }

  private func prepare() async throws {
    guard !busy, !chosen.isEmpty, let owner = backend.userID else { return }
    let session = backend.sessionGeneration
    busy = true
    defer { busy = false }
    do {
      let token: String
      if let link = openLink, link.sameSelection(chosen, among: pins) { token = link.token }
      else { token = try await backend.shareCityPlaces(city: city, selected: chosen) }
      guard !Task.isCancelled, backend.userID == owner, backend.sessionGeneration == session else { return }
      let devOrigin = ProcessInfo.processInfo.environment["SHELVR_WEB_URL"].flatMap(URL.init(string:))
      let origin = backend.environment.variant == .development ? devOrigin : nil
      share = (origin ?? URL(string: "https://tryshelvr.app")!).appendingPathComponent("p").appendingPathComponent(token)
      message = ""
    } catch {
      guard !Task.isCancelled, backend.userID == owner, backend.sessionGeneration == session else { return }
      if SaveFailure(error) == .proRequired { throw error }
      Analytics.capture("plan_ask_failed", ["reason": "link"])
      message = copy("plan.askFailedTitle")
    }
  }
}
