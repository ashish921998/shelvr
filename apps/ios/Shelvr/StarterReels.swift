import CoreLocation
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
    guard let account else { return nil }
    if let id = UserDefaults.standard.string(forKey: StarterCity.key(account)), let reel = all.first(where: { $0.id == id }) {
      return reel
    }
    let manager = CLLocationManager()
    guard [.authorizedWhenInUse, .authorizedAlways].contains(manager.authorizationStatus),
      let here = manager.location?.coordinate else { return nil }
    let anchors = all.compactMap { reel in
      reel.places.first.map { StarterCity.Anchor(id: reel.id, lat: $0.lat, lng: $0.lng) }
    }
    let id = StarterCity.nearest(latitude: here.latitude, longitude: here.longitude, among: anchors)
    return all.first { $0.id == id }
  }

  func pendingDemoOperation(for account: String) -> String? {
    guard let data = UserDefaults.standard.data(forKey: OnboardingHandoff.key(account)),
      let pending = try? JSONDecoder().decode(OnboardingHandoff.self, from: data),
      let link = pending.url, StarterCity.isSaved(url, among: [link.absoluteString]) else { return nil }
    return pending.operation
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
    ZStack(alignment: .bottomLeading) {
      Color.black
      Color.clear.overlay { FirstRunPicture(name: reel.poster, ext: "jpg").scaledToFill() }.clipped()
      LinearGradient(colors: [.clear, .black.opacity(0.72)], startPoint: .center, endPoint: .bottom)
      VStack(alignment: .leading, spacing: 2) {
        Text(copy(reel.cityKey)).font(.headline.bold()).lineLimit(1)
        Text(reel.creator).font(.caption).lineLimit(1).opacity(0.85)
      }
      .foregroundStyle(.white).padding(12)
    }
    .overlay(alignment: .topLeading) {
      Label(copy("passport.placesCount", count: reel.places.count), systemImage: "mappin.and.ellipse")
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
    .accessibilityLabel([copy(reel.cityKey), copy("passport.placesCount", count: reel.places.count), reel.creator]
      .joined(separator: ", "))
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
      HStack(spacing: 12) {
        Color.black
          .overlay { FirstRunPicture(name: reel.poster, ext: "jpg").scaledToFill() }
          .overlay { Image(systemName: "play.fill").font(.footnote).foregroundStyle(.white) }
          .frame(width: 44, height: 56)
          .clipShape(.rect(cornerRadius: 10, style: .continuous))
          .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 2) {
          Text(copy("starterReels.mapTitle", ["city": copy(reel.cityKey)])).font(.headline.bold())
          Text(copy("starterReels.mapBody")).font(.subheadline).foregroundStyle(palette.muted)
        }
        .multilineTextAlignment(.leading)
        Spacer(minLength: 0)
        Image(systemName: "chevron.right").font(.footnote.bold()).foregroundStyle(palette.muted).accessibilityHidden(true)
      }
      .foregroundStyle(palette.foreground)
      .padding(10)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(palette.frame, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
      .shadow(color: palette.shadow.opacity(0.14), radius: 8, y: 3)
    }
    .padding(.horizontal, 20)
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
  @State private var pending: PastedLink?
  @State private var saving = false
  @State private var billing: BillingDestination?
  @State private var resumeSave = false
  @State private var errorMessage: String?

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
              Color.black
              Color.clear.overlay { FirstRunPicture(name: reel.poster, ext: "jpg").scaledToFill() }.clipped()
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
          if let errorMessage { Text(errorMessage).font(.footnote).foregroundStyle(.red) }
          Button(action: save) {
            Label(copy("starterReels.save"), systemImage: "bookmark.fill").bold().frame(maxWidth: .infinity)
          }
          .inkButton(palette)
          .disabled(saving)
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
    .sheet(item: $billing, onDismiss: {
      if resumeSave { resumeSave = false; save() }
    }) { destination in
      BillingSheet(destination: destination, placement: "starter_reel", confirmed: { resumeSave = true })
    }
  }

  private func save() {
    guard !saving, let owner = backend.userID, let link = PastedLink(reel.url.absoluteString, retrying: pending) else { return }
    let generation = backend.sessionGeneration
    func ownsSaveSession() -> Bool {
      !Task.isCancelled && backend.userID == owner && backend.sessionGeneration == generation
    }
    let operationID = reel.pendingDemoOperation(for: owner) ?? link.operationID
    let properties = ["save_source": "manual_link", "save_kind": "link", "operation_id": operationID,
      "starter_city": reel.id, "from": from]
    Analytics.capture("save_attempt_started", properties, distinctId: owner)
    let analyticsSessionID = Analytics.sessionID
    pending = link
    saving = true
    errorMessage = nil
    Task {
      defer { saving = false }
      do {
        _ = try await backend.saveLink(link.url, operationID: operationID, source: .manualLink,
          analyticsSessionID: analyticsSessionID) {
          guard ownsSaveSession() else { throw CancellationError() }
        }
        guard ownsSaveSession() else { return }
        Analytics.capture("starter_reel_saved", ["city": reel.id, "from": from], distinctId: owner)
        if let resumed = PaywallFunnel.shared.resume("starter_reel") { Analytics.capture("paywall_blocked_action_resumed", resumed) }
        dismiss()
      } catch {
        guard ownsSaveSession() else { return }
        var failure = properties
        failure["stage"] = SaveFailure(error) == .proRequired ? "pro_required" : "other"
        Analytics.capture("save_failed", failure, distinctId: owner)
        if SaveFailure(error) == .proRequired {
          errorMessage = copy("freePlan.leftBody")
          PaywallFunnel.shared.block("starter_reel")
          billing = .paywall
        } else { errorMessage = copy("errors.tryAgain") }
      }
    }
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
