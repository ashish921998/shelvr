import CoreLocation
import ShelvrInbox
import ShelvrKit
import SwiftUI

struct SampleReel: Decodable, Identifiable {
  struct Spot: Decodable { let name: String; let lat, lng: Double }
  let id, creator: String
  let url: URL
  let places: [Spot]

  var coordinates: [CLLocationCoordinate2D] { places.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lng) } }

  var cityKey: String { "tripTeaser.city" + id.split(separator: "-").map { $0.capitalized }.joined() }

  var poster: String { "library-city-" + id }

  static let all: [Self] = {
    guard let file = Bundle.main.url(forResource: "OnboardingReels", withExtension: "json"),
      let data = try? Data(contentsOf: file), let reels = try? JSONDecoder().decode([Self].self, from: data)
    else { return [] }
    return reels
  }()

  static func starter(for account: String?) -> Self? {
    guard let account,
      let id = StarterCity.pick(all.map(\.id), stored: UserDefaults.standard.string(forKey: StarterCity.key(account)))
    else { return nil }
    return all.first { $0.id == id }
  }

  func pendingDemoOperation(for account: String) -> String? {
    StarterCity.pendingOperation(for: url, handoff: UserDefaults.standard.data(forKey: OnboardingHandoff.key(account)))
  }

  func earlierOperation(for account: String) -> String? {
    pendingDemoOperation(for: account)
      ?? StarterCity.queuedOperation(for: url, among: ShareInbox.system()?.queuedLinks(owner: account) ?? [])
  }

  func mapPlaces(city: String) -> [MapPlace] {
    places.enumerated().map { index, spot in
      MapPlace.starter(reel: id, index: index, name: spot.name, lat: spot.lat, lng: spot.lng, city: city)
    }
  }
}

struct StarterReelsSection: View {
  let saved: [LibrarySave]
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @State private var opened: SampleReel?

  private var reels: [SampleReel] {
    let picked = backend.userID.flatMap { UserDefaults.standard.string(forKey: StarterCity.key($0)) }
    let fresh = SampleReel.all.filter { !StarterCity.isSaved($0.url, among: saved.map(\.url)) }
      .sorted { copy($0.cityKey).localizedStandardCompare(copy($1.cityKey)) == .orderedAscending }
    let order = StarterCity.ordered(fresh.map(\.id), first: picked)
    return order.compactMap { id in fresh.first { $0.id == id } }
  }

  var body: some View {
    let reels = reels
    if !reels.isEmpty {
      VStack(alignment: .leading, spacing: 12) {
        VStack(alignment: .leading, spacing: 4) {
          Text(copy("starterReels.title")).displayFont(.title3).accessibilityAddTraits(.isHeader)
          Text(copy("starterReels.body")).font(.subheadline).foregroundStyle(palette.muted)
        }
        .padding(.horizontal, 20)
        ScrollView(.horizontal, showsIndicators: false) {
          LazyHStack(spacing: 10) {
            ForEach(reels) { reel in
              Button {
                Analytics.capture("starter_reel_opened", ["city": reel.id, "from": "explore"])
                opened = reel
              } label: { card(reel) }
            }
          }
        }
        .contentMargins(.horizontal, 20, for: .scrollContent)
      }
      .sheet(item: $opened) { reel in StarterReelSheet(reel: reel, from: "explore") }
    }
  }

  private func card(_ reel: SampleReel) -> some View {
    let city = copy(reel.cityKey)
    let places = copy("passport.placesCount", count: reel.places.count)
    return ZStack(alignment: .bottomLeading) {
      StarterPoster(reel: reel)
      LinearGradient(colors: [.clear, .black.opacity(0.72)], startPoint: .center, endPoint: .bottom)
      VStack(alignment: .leading, spacing: 2) {
        Text(city).font(.headline.bold()).lineLimit(1)
        Text(reel.creator).font(.caption).lineLimit(1).opacity(0.85)
      }
      .foregroundStyle(.white).padding(12)
    }
    .overlay(alignment: .topLeading) {
      Label(places, systemImage: "mappin.and.ellipse")
        .font(.caption.bold()).foregroundStyle(.white)
        .padding(.horizontal, 8).padding(.vertical, 4)
        .background(.black.opacity(0.45), in: Capsule())
        .padding(10)
    }
    .overlay(alignment: .center) {
      Image(systemName: "play.fill").font(.title3).foregroundStyle(.white)
        .frame(width: 44, height: 44).background(.black.opacity(0.35), in: Circle())
    }
    .frame(width: 148, height: 236)
    .clipShape(.rect(cornerRadius: 22, style: .continuous))
    .accessibilityElement(children: .ignore)
    .accessibilityLabel([city, places, reel.creator].joined(separator: ", "))
  }
}

struct StarterMapCard: View {
  let reel: SampleReel
  let palette: HomeChromePalette
  @Environment(\.copy) private var copy
  @State private var opened = false

  var body: some View {
    Button {
      Analytics.capture("starter_reel_opened", ["city": reel.id, "from": "map"])
      opened = true
    } label: {
      HStack(spacing: ShelvrStyle.Space.row) {
        StarterPoster(reel: reel)
          .placeTile()
          .overlay {
            Image(systemName: "play.fill").font(.caption.bold()).foregroundStyle(.white)
              .frame(width: 26, height: 26)
              .background(.black.opacity(0.45), in: Circle())
          }
          .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: ShelvrStyle.Space.tight) {
          Text(copy("starterReels.mapTitle", ["city": copy(reel.cityKey)])).font(.subheadline.weight(.semibold))
          Text(copy("starterReels.mapBody")).font(.footnote.weight(.medium)).foregroundStyle(.primary.opacity(0.9))
        }
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, alignment: .leading)
        Image(systemName: "chevron.forward").font(.footnote.bold()).foregroundStyle(palette.muted).accessibilityHidden(true)
      }
      .foregroundStyle(.primary)
      .padding(ShelvrStyle.Space.related)
      .padding(.trailing, ShelvrStyle.Space.related)
      .mapChrome(.rect(cornerRadius: ShelvrStyle.Radius.story), palette: palette)
      .contentShape(.rect(cornerRadius: ShelvrStyle.Radius.story))
    }
    .padding(.horizontal, ShelvrStyle.Space.screen)
    .sheet(isPresented: $opened) { StarterReelSheet(reel: reel, from: "map") }
  }
}

struct StarterReelSheet: View {
  let reel: SampleReel
  let from: String
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.dismiss) private var dismiss
  @Environment(\.openURL) private var openURL
  @State private var playing = false
  @State private var saving = false
  @State private var billing: BillingDestination?
  @State private var resumeSave = false
  @State private var errorMessage: String?
  @State private var earlierOperation: String?
  @State private var inLibrary = false

  var body: some View {
    let city = copy(reel.cityKey)
    PaletteSheetBody { palette in
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          VStack(alignment: .leading, spacing: 4) {
            Text(copy("aha.cityPlaces", ["city": city])).font(.title.bold()).accessibilityAddTraits(.isHeader)
            Text(copy("aha.fromReel", ["handle": reel.creator])).font(.subheadline).foregroundStyle(palette.muted)
          }
          HStack(alignment: .top, spacing: 14) {
            ZStack {
              StarterPoster(reel: reel)
              ReelPlayer(url: reel.url.appending(path: "embed/"), playing: $playing)
                .opacity(playing ? 1 : 0).allowsHitTesting(false)
            }
            .frame(width: 128, height: 228)
            .clipShape(.rect(cornerRadius: 18, style: .continuous))
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 10) {
              ForEach(Array(reel.places.enumerated()), id: \.offset) { index, spot in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                  Text((index + 1).formatted()).font(.caption.bold()).foregroundStyle(palette.onInk)
                    .frame(width: 22, height: 22).background(palette.ink, in: Circle())
                  Text(spot.name).font(.body.weight(.semibold)).lineLimit(2)
                }
              }
            }
            .padding(.top, 4)
          }
          OnboardingSampleMap(key: "starter-" + reel.id, names: reel.places.map(\.name), places: reel.coordinates, height: 220)
          if let errorMessage { Text(errorMessage).font(.footnote).foregroundStyle(palette.danger) }
          Button(action: save) {
            Label(copy(inLibrary ? "sharedLists.youSaved" : "starterReels.save"),
              systemImage: inLibrary ? "checkmark" : "bookmark.fill").bold().frame(maxWidth: .infinity)
          }
          .inkButton(palette)
          .disabled(saving || inLibrary)
          Button { openURL(reel.url) } label: {
            Label(copy("starterReels.openReel"), systemImage: "arrow.up.right").frame(maxWidth: .infinity, minHeight: 44)
          }
          .foregroundStyle(palette.foreground)
        }
        .padding(20)
      }
      .scrollBounceBehavior(.basedOnSize)
    }
    .presentationDetents([.large])
    .presentationDragIndicator(.visible)
    .task {
      do {
        for try await page in backend.libraryPage(after: nil, live: true) {
          inLibrary = StarterCity.isSaved(reel.url, among: page.page.map(\.url))
        }
      } catch {}
    }
    .onAppear {
      if earlierOperation == nil, let owner = backend.userID { earlierOperation = reel.earlierOperation(for: owner) }
    }
    .sheet(item: $billing, onDismiss: {
      if resumeSave { resumeSave = false; save() }
    }) { destination in
      BillingSheet(destination: destination, placement: "starter_reel", confirmed: { resumeSave = true })
    }
  }

  private func save() {
    guard !saving, !inLibrary, let owner = backend.userID else { return }
    let generation = backend.sessionGeneration
    func ownsSaveSession() -> Bool {
      !Task.isCancelled && backend.userID == owner && backend.sessionGeneration == generation
    }
    let operationID = earlierOperation ?? reel.earlierOperation(for: owner)
      ?? StarterCity.saveOperation(for: reel.url, owner: owner)
    earlierOperation = operationID
    let properties = ["save_source": "manual_link", "save_kind": "link", "operation_id": operationID,
      "starter_city": reel.id, "from": from]
    Analytics.capture("save_attempt_started", properties, distinctId: owner)
    let analyticsSessionID = Analytics.sessionID
    saving = true
    errorMessage = nil
    Task {
      defer { saving = false }
      do {
        _ = try await backend.saveLink(reel.url.absoluteString, operationID: operationID, source: .manualLink,
          analyticsSessionID: analyticsSessionID) {
          guard ownsSaveSession() else { throw CancellationError() }
        }
        guard ownsSaveSession() else { return }
        Analytics.capture("starter_reel_saved", ["city": reel.id, "from": from], distinctId: owner)
        if let resumed = PaywallFunnel.shared.resume("starter_reel") { Analytics.capture("paywall_blocked_action_resumed", resumed) }
        dismiss()
      } catch {
        guard ownsSaveSession() else { return }
        let proRequired = SaveFailure(error) == .proRequired
        var failure = properties
        failure["stage"] = proRequired ? "pro_required" : "other"
        Analytics.capture("save_failed", failure, distinctId: owner)
        if proRequired {
          errorMessage = copy("freePlan.leftBody")
          PaywallFunnel.shared.block("starter_reel")
          billing = .paywall
        } else { errorMessage = copy("errors.tryAgain") }
      }
    }
  }
}

private struct StarterPoster: View {
  let reel: SampleReel

  var body: some View {
    Color.black.overlay { FirstRunPicture(name: reel.poster, ext: "jpg").scaledToFill() }.clipped()
  }
}

private struct PaletteSheetBody<Content: View>: View {
  @ViewBuilder let content: (HomeChromePalette) -> Content
  @Environment(\.colorScheme) private var scheme

  var body: some View {
    let palette = HomeChromePalette(scheme).raised
    content(palette)
      .foregroundStyle(palette.foreground)
      .environment(\.palette, palette)
      .presentationBackground(palette.background)
  }
}
