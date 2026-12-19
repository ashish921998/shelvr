import ShelvrKit
import SwiftUI

private struct CityActionLabel: View {
  let title: String
  let symbol: String
  let palette: HomeChromePalette
  @Environment(\.isEnabled) private var enabled

  var body: some View {
    HStack(spacing: ShelvrStyle.Space.tight) {
      Image(systemName: symbol).foregroundStyle(palette.primaryText).accessibilityHidden(true)
      Text(title).multilineTextAlignment(.center)
    }
    .font(.subheadline.bold())
    .padding(.horizontal, ShelvrStyle.Space.row)
    .padding(.vertical, ShelvrStyle.Space.related)
    .pill(palette, radius: ShelvrStyle.Radius.card)
    .frame(minHeight: ShelvrStyle.hitTarget)
    .contentShape(Rectangle())
    .opacity(enabled ? 1 : 0.5)
  }
}

struct CityVotesView<Leading: View>: View {
  let city: String
  let index: CityVoteIndex
  let saves: [LibrarySave]
  let palette: HomeChromePalette
  let details: [MetaLine.Part]
  let open: (AppLink) -> Void
  @ViewBuilder let leading: Leading
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @State private var votes: CityVotes?
  @State private var loaded = false
  @State private var failed = false
  @State private var attempt = 0
  @State private var asking: VoteAsk?
  @State private var destination: AppLink?
  @State private var seen = false

  var body: some View {
    VStack(alignment: .leading, spacing: ShelvrStyle.Space.related) {
      ViewThatFits(in: .horizontal) {
        HStack(spacing: ShelvrStyle.Space.related) {
          leading
          Spacer(minLength: 0)
          voteButton
        }
        VStack(alignment: .leading, spacing: ShelvrStyle.Space.tight) {
          leading
          voteButton
        }
      }
      MetaLine(parts: details)
      if failed { Button(copy("common.retry")) { attempt += 1 } }
      if let votes {
        CityVoteResults(city: city, votes: votes, index: index, saves: saves, open: open)
      }
    }
    .sheet(item: $asking, onDismiss: {
      if let destination {
        self.destination = nil
        open(destination)
      }
    }) { ask in
      HelpMePickSheet(city: city, saves: saves, index: index, votes: votes, canShare: loaded && !failed, shortlist: ask.shortlist) {
        destination = .item($0.itemID)
        asking = nil
      }
      .paletteSheet()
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

  private var voteButton: some View {
    Button {
      asking = VoteAsk(shortlist: CityShortlist(index: index, votes: votes))
    } label: {
      CityActionLabel(title: copy("plan.helpPick"), symbol: "shuffle", palette: palette)
    }
  }
}

private struct VoteAsk: Identifiable {
  let id = UUID()
  let shortlist: CityShortlist
}

private struct HelpMePickSheet: View {
  private struct VoteLink: Identifiable {
    let url: URL
    var id: URL { url }
  }

  let city: String
  let saves: [LibrarySave]
  let index: CityVoteIndex
  let votes: CityVotes?
  let canShare: Bool
  @State var shortlist: CityShortlist
  let viewSave: (CityPlace) -> Void
  @Environment(\.palette) private var palette
  @Environment(Backend.self) private var backend
  @Environment(PlanAccess.self) private var access
  @Environment(\.copy) private var copy
  @Environment(\.dismiss) private var dismiss
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var sharing: VoteLink?
  @State private var reviewing = false
  @State private var solo: CityPlace?
  @State private var message = ""
  @State private var linkGate = SocialOperation(placement: "plan_vote")

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(spacing: ShelvrStyle.Space.related) {
          Text(copy("goOut.question")).displayFont(.title).accessibilityAddTraits(.isHeader)
          Text(copy("plan.pickHint", ["limit": CityShortlist.limit.formatted()]))
            .font(.subheadline).foregroundStyle(palette.muted)
          if chosen.isEmpty {
            ClayArtwork(icon: .map, side: 98).frame(height: 164)
          } else {
            ShortlistPostcards(picks: chosen, saves: saves)
          }
          shortlistHeader
          LazyVStack(spacing: 0) {
            ForEach(reviewing ? chosen : shortlist.places) { pin in
              Divider().overlay(palette.border)
              pickRow(pin)
            }
          }
          if typeSize.isAccessibilitySize { voteBar }
        }
        .multilineTextAlignment(.center)
        .padding(.horizontal, ShelvrStyle.Space.screen)
      }
      .id(reviewing)
      .safeAreaInset(edge: .bottom, spacing: 0) {
        if !typeSize.isAccessibilitySize { voteBar.padding(.horizontal, ShelvrStyle.Space.screen).background(palette.background) }
      }
      .disabled(linkGate.busy)
      .background(palette.background)
      .foregroundStyle(palette.foreground)
      .navigationTitle(city)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(copy("common.close"), systemImage: "xmark") { dismiss() }.disabled(linkGate.busy)
        }
      }
      .navigationDestination(item: $solo) { place in
        SoloPickView(city: city, saves: saves, shortlist: shortlist, place: place, viewSave: viewSave)
      }
      .interactiveDismissDisabled(linkGate.busy)
    }
    .onChange(of: index.pins) {
      shortlist.updatePlaces(index)
      message = ""
      if chosen.isEmpty { reviewing = false }
      if let solo, !chosen.contains(solo) { self.solo = nil }
    }
    .onChange(of: votes?.token, initial: true) {
      shortlist.restore(votes)
    }
    .sheet(item: $sharing) { link in ActivitySheet(items: [link.url]) }
    .socialOperation(linkGate, failure: copy("plan.askFailedTitle"), close: copy("common.close"))
  }

  private var shortlistHeader: some View {
    HStack {
      Text(copy(reviewing ? "plan.title" : "plan.yourSaves")).displayFont(.title3).accessibilityAddTraits(.isHeader)
      Spacer()
      if reviewing {
        Button(copy("common.seeAll")) { reviewing = false }
          .font(.subheadline.bold()).foregroundStyle(palette.primaryText)
          .frame(minHeight: ShelvrStyle.hitTarget)
      } else if shortlist.canShuffle {
        Button {
          changeSelection { shortlist.shuffle() }
        } label: {
          Label(copy("plan.shuffle"), systemImage: "shuffle")
            .font(.subheadline.bold()).foregroundStyle(palette.primaryText)
            .frame(minHeight: ShelvrStyle.hitTarget)
        }
      }
    }
  }

  private func changeSelection(_ update: () -> Void) {
    message = ""
    withAnimation(reduceMotion ? nil : .snappy(duration: 0.3)) {
      update()
      if chosen.isEmpty { reviewing = false }
    }
  }

  private func pickRow(_ pin: CityPlace) -> some View {
    let picked = chosen.contains(pin)
    let full = !picked && chosen.count == CityShortlist.limit
    return Button {
      changeSelection { shortlist.toggle(pin) }
    } label: {
      HStack(spacing: ShelvrStyle.Space.row) {
        ShortlistPhoto(pin: pin, saves: saves).placeTile()
        VStack(alignment: .leading, spacing: 2) {
          Text(pin.name).font(.headline)
          if let category = copy.placeCategory(pin.category) {
            Text(category).font(.subheadline).foregroundStyle(palette.muted)
          }
        }
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, alignment: .leading)
        Image(systemName: picked ? "checkmark.circle.fill" : "circle")
          .font(.title2)
          .foregroundStyle(picked ? palette.onHoney : palette.muted, palette.honey)
          .accessibilityHidden(true)
      }
      .padding(.vertical, ShelvrStyle.Space.related)
      .contentShape(Rectangle())
      .opacity(full ? 0.55 : 1)
    }
    .buttonStyle(HomeChromePressStyle())
    .disabled(full)
    .accessibilityAddTraits(picked ? .isSelected : [])
  }

  private var voteBar: some View {
    VStack(spacing: 0) {
      if shortlist.hasVoteConflict {
        Text(copy("plan.voteConflict")).padding(.top, ShelvrStyle.Space.related)
      } else if !message.isEmpty {
        Text(message).padding(.top, ShelvrStyle.Space.related)
      } else if !chosen.isEmpty, let link = openLink, !link.sameSelection(chosen, among: shortlist.index) {
        Text(copy("plan.newLinkHint")).padding(.top, ShelvrStyle.Space.related)
      }
      Button { reviewing.toggle() } label: {
        HStack(spacing: ShelvrStyle.Space.related) {
          HStack(spacing: ShelvrStyle.Space.tight) {
            ForEach(0..<CityShortlist.limit, id: \.self) { index in
              Capsule().fill(index < chosen.count ? palette.honey : palette.stroke)
                .frame(width: ShelvrStyle.Space.row, height: ShelvrStyle.Space.tight)
            }
          }
          .accessibilityHidden(true)
          Text(copy("plan.askSelected", ["selected": chosen.count.formatted(), "limit": CityShortlist.limit.formatted()]))
            .font(.subheadline.weight(.semibold)).monospacedDigit()
          if !chosen.isEmpty {
            Image(systemName: reviewing ? "chevron.down" : "chevron.up")
              .font(.caption.bold()).foregroundStyle(palette.muted).accessibilityHidden(true)
          }
        }
        .frame(maxWidth: .infinity, minHeight: ShelvrStyle.hitTarget)
        .contentShape(Rectangle())
      }
      .buttonStyle(HomeChromePressStyle())
      .disabled(chosen.isEmpty)
      .accessibilityHint(copy(reviewing ? "common.seeAll" : "plan.title"))
      Button {
        Analytics.capture("plan_ask_opened", ["has_link": openLink != nil])
        if access.pro { linkGate.run(presentVoteLink) }
        else { linkGate.askToPurchase(then: presentVoteLink) }
      } label: {
        if linkGate.busy { ProgressView() }
        else { Label(copy("plan.ask"), systemImage: "paperplane.fill") }
      }
      .buttonStyle(ShelvrPrimaryStyle(compact: true))
      .accessibilityLabel(copy("plan.ask"))
      .accessibilityHint(copy("plan.askHint"))
      .disabled(chosen.isEmpty || shortlist.hasVoteConflict || access.checkingPro || !canShare)
      Button { solo = shortlist.pick() } label: {
        Label(copy("plan.pickForMe"), systemImage: "dice.fill")
          .font(.headline).foregroundStyle(palette.primaryText)
          .frame(maxWidth: .infinity, minHeight: ShelvrStyle.hitTarget)
          .contentShape(Rectangle())
      }
      .buttonStyle(HomeChromePressStyle())
      .disabled(chosen.isEmpty)
      .opacity(chosen.isEmpty ? 0.4 : 1)
    }
    .font(.footnote)
    .multilineTextAlignment(.center)
    .background(palette.background)
    .overlay(alignment: .top) { Divider().overlay(palette.border) }
  }

  private var chosen: [CityPlace] { shortlist.picks }
  private var openLink: CityVotes? { votes.flatMap { $0.isOpen(at: .now) ? $0 : nil } }

  private func presentVoteLink() async throws {
    guard !chosen.isEmpty, !shortlist.hasVoteConflict, let owner = backend.userID else { return }
    let session = backend.sessionGeneration
    do {
      let token: String
      if let link = openLink, link.sameSelection(chosen, among: shortlist.index) { token = link.token }
      else { token = try await backend.shareCityPlaces(city: city, selected: chosen) }
      guard !Task.isCancelled, backend.userID == owner, backend.sessionGeneration == session else { return }
      let devOrigin = ProcessInfo.processInfo.environment["SHELVR_WEB_URL"].flatMap(URL.init(string:))
      let origin = backend.environment.variant == .development ? devOrigin : nil
      let base = origin ?? URL(string: "https://tryshelvr.app")!
      sharing = VoteLink(url: base.appendingPathComponent("p").appendingPathComponent(token))
      message = ""
    } catch {
      guard !Task.isCancelled, backend.userID == owner, backend.sessionGeneration == session else { return }
      if SaveFailure(error) == .proRequired { throw error }
      Analytics.capture("plan_ask_failed", ["reason": "link"])
      message = copy("plan.askFailedTitle")
    }
  }
}
