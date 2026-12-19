import ShelvrKit
import SwiftUI

struct CityVoteResults: View {
  let city: String
  let votes: CityVotes
  let pins: [CityPlace]
  let saves: [LibrarySave]
  let open: (AppLink) -> Void
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @State private var showing = false
  @State private var destination: AppLink?

  var body: some View {
    TimelineView(.periodic(from: .now, by: 60)) { context in
      if votes.voters > 0 {
        summary(at: context.date)
      } else if votes.isOpen(at: context.date) {
        Text(copy("plan.noVotesYet")).font(.subheadline).foregroundStyle(palette.muted)
      }
    }
    .sheet(isPresented: $showing, onDismiss: {
      if let destination {
        self.destination = nil
        open(destination)
      }
    }) {
      VoteBreakdown(city: city, votes: votes, pins: pins, saves: saves) { place in
        destination = .item(place.itemId)
        showing = false
      }
      .paletteSheet()
    }
    .onChange(of: votes.token) { showing = false }
    .onChange(of: votes.voters) { if votes.voters == 0 { showing = false } }
  }

  private func summary(at date: Date) -> some View {
    let agreed = votes.agreed
    return Button { showing = true } label: {
      HStack(spacing: ShelvrStyle.Space.row) {
        if let first = agreed.first, let pin = votes.pin(for: first, among: pins) {
          ShortlistPhoto(pin: pin, saves: saves).placeTile()
        } else {
          Image(systemName: agreed.isEmpty ? "chart.bar.fill" : "checkmark.seal.fill")
            .font(.title2).foregroundStyle(palette.primaryText)
        }
        VStack(alignment: .leading, spacing: ShelvrStyle.Space.tight) {
          Text(copy(agreed.isEmpty ? "plan.results" : "plan.agreed"))
            .font(.subheadline.bold()).foregroundStyle(palette.primaryText)
          if !agreed.isEmpty {
            Text(agreed.map(\.name).formatted(.list(type: .and))).font(.headline).lineLimit(2)
          }
          Text(copy(votes.isOpen(at: date) ? "plan.voterCount" : "plan.votingClosed", count: votes.voters))
            .font(.footnote).foregroundStyle(palette.muted)
        }
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, alignment: .leading)
        Image(systemName: "chevron.right").font(.subheadline.bold()).foregroundStyle(palette.muted)
          .accessibilityHidden(true)
      }
      .padding(ShelvrStyle.Space.inset)
      .pill(palette, radius: ShelvrStyle.Radius.action)
      .contentShape(.rect(cornerRadius: ShelvrStyle.Radius.action))
    }
    .buttonStyle(HomeChromePressStyle())
    .padding(.top, ShelvrStyle.Space.related)
  }
}

private struct VoteBreakdown: View {
  let city: String
  let votes: CityVotes
  let pins: [CityPlace]
  let saves: [LibrarySave]
  let viewSave: (CityVotes.Place) -> Void
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.dismiss) private var dismiss
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    let agreed = votes.agreed
    let remaining = votes.remaining
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: ShelvrStyle.Space.row) {
          VStack(alignment: .leading, spacing: ShelvrStyle.Space.tight) {
            Text(city).displayFont(.title).accessibilityAddTraits(.isHeader)
            TimelineView(.periodic(from: .now, by: 60)) { context in
              Text(copy(votes.isOpen(at: context.date) ? "plan.voterCount" : "plan.votingClosed", count: votes.voters))
                .font(.subheadline).foregroundStyle(palette.muted)
            }
          }
          if !agreed.isEmpty {
            Label(copy("plan.agreed"), systemImage: "checkmark.seal.fill")
              .displayFont(.title3).foregroundStyle(palette.primaryText)
              .accessibilityAddTraits(.isHeader)
              .padding(.top, ShelvrStyle.Space.related)
            ForEach(agreed) { place in
              matchCard(place)
            }
          }
          if !remaining.isEmpty {
            Text(copy(remainingTitle)).displayFont(.title3)
              .accessibilityAddTraits(.isHeader).padding(.top, ShelvrStyle.Space.related)
            ForEach(remaining) { place in
              resultRow(place)
              if place.id != remaining.last?.id { Divider().overlay(palette.border) }
            }
          }
        }
        .padding(ShelvrStyle.Space.screen)
      }
      .background(palette.background)
      .foregroundStyle(palette.foreground)
      .navigationTitle(copy("plan.results"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { Button(copy("common.done")) { dismiss() } }
    }
  }

  private var remainingTitle: String {
    if votes.voters < 2 { return "plan.title" }
    return votes.agreed.isEmpty ? "plan.noMatch" : "plan.others"
  }

  @ViewBuilder private func photo(_ place: CityVotes.Place) -> some View {
    if let pin = votes.pin(for: place, among: pins) {
      ShortlistPhoto(pin: pin, saves: saves)
    } else {
      palette.frame.overlay { ClayArtwork(icon: .pin, side: ShelvrStyle.hitTarget) }
    }
  }

  private func matchCard(_ place: CityVotes.Place) -> some View {
    Button { viewSave(place) } label: {
      HStack(alignment: .bottom, spacing: ShelvrStyle.Space.related) {
        VStack(alignment: .leading, spacing: ShelvrStyle.Space.related) {
          Label(copy("plan.yesOf", ["yes": place.picks.formatted(), "total": votes.voters.formatted()]),
            systemImage: "checkmark")
            .font(.footnote.bold()).foregroundStyle(palette.onHoney)
            .padding(.horizontal, ShelvrStyle.Space.row).padding(.vertical, 6)
            .background(palette.honey, in: Capsule())
          Text(place.name).displayFont(.title3)
        }
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, alignment: .leading)
        Image(systemName: "chevron.right").font(.headline).accessibilityHidden(true)
      }
      .foregroundStyle(palette.onPhoto)
      .padding(ShelvrStyle.Space.inset)
      .frame(minHeight: 146, alignment: .bottom)
      .background {
        photo(place).overlay {
          LinearGradient(colors: [.black.opacity(0.05), .black.opacity(0.88)], startPoint: .top, endPoint: .bottom)
        }
      }
      .clipShape(.rect(cornerRadius: ShelvrStyle.Radius.card))
      .contentShape(Rectangle())
    }
    .buttonStyle(HomeChromePressStyle())
    .accessibilityHint(copy("capture.viewSave"))
  }

  private func resultRow(_ place: CityVotes.Place) -> some View {
    let missing = votes.unanswered(place)
    return Button { viewSave(place) } label: {
      HStack(spacing: ShelvrStyle.Space.row) {
        if !typeSize.isAccessibilitySize { photo(place).placeTile() }
        VStack(alignment: .leading, spacing: ShelvrStyle.Space.tight) {
          Text(place.name).font(.headline)
          Text(copy("plan.tally", ["picks": place.picks.formatted(), "passes": place.passes.formatted()]))
            .font(.subheadline).foregroundStyle(palette.muted)
          if missing > 0 {
            Text(copy("plan.unanswered", ["number": missing.formatted()]))
              .font(.footnote).foregroundStyle(palette.muted)
          }
        }
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, alignment: .leading)
        Image(systemName: "chevron.right").font(.footnote.bold()).foregroundStyle(palette.muted)
          .accessibilityHidden(true)
      }
      .frame(minHeight: ShelvrStyle.hitTarget)
      .contentShape(Rectangle())
    }
    .buttonStyle(HomeChromePressStyle())
    .accessibilityHint(copy("capture.viewSave"))
  }
}
