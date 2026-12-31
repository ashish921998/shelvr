import MapKit
import ShelvrInbox
import ShelvrKit
import SwiftUI

struct TripStayPicker: View {
  let city: String
  var label: String?
  var country: String?
  @Binding var stay: TripSetup.Stay?
  var decideLater: (() -> Void)?
  var removed: (() -> Void)?
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @State private var kind: TripSetup.StayKind?
  @State private var query = ""
  @State private var results = [TripSetup.Stay]()
  @State private var searching = false
  @State private var searchMessage: String?
  @State private var attempt = 0
  @State private var savedCenter: CLLocationCoordinate2D?
  @State private var cityCenter: CLLocationCoordinate2D?
  @State private var pickingPin = false
  @State private var searchAllowed: Bool?

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      if let stay {
        chosen(stay)
      } else if let kind {
        search(kind)
      } else {
        kinds
      }
    }
    .task(id: city) { await locate() }
    .task {
      do {
        for try await allowed in backend.query("aiConsent:allowed", with: [:], as: Bool.self) { searchAllowed = allowed }
      } catch { searchAllowed = nil }
    }
    .task(id: SearchKey(kind: kind, query: query, allowed: searchAllowed, attempt: attempt)) { await find() }
    .sheet(isPresented: $pickingPin) {
      TripStayPin(center: savedCenter ?? cityCenter) { place in
        pickingPin = false
        stay = .init(kind: kind, name: place.name, lat: place.lat, lng: place.lng)
      }
      .paletteSheet()
    }
  }

  private var searchPlace: String { label ?? city }

  private struct SearchKey: Equatable { let kind: TripSetup.StayKind?; let query: String; let allowed: Bool?; let attempt: Int }

  private var kinds: some View {
    VStack(alignment: .leading, spacing: 10) {
      ForEach(TripSetup.StayKind.allCases, id: \.self) { option in
        ShelvrChoice(title: copy(Self.titleKey(option)), detail: copy(Self.detailKey(option)), emoji: Self.emoji(option),
          selected: false) { kind = option }
      }
      if let decideLater {
        Button(action: decideLater) {
          Text(copy("tripSetup.decideLater")).font(.headline).foregroundStyle(palette.foreground)
            .frame(maxWidth: .infinity, minHeight: 52)
            .overlay {
              RoundedRectangle(cornerRadius: ShelvrStyle.Radius.option, style: .continuous)
                .strokeBorder(palette.border, style: StrokeStyle(lineWidth: 1.5, dash: [6, 5]))
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(HomeChromePressStyle())
      }
    }
  }

  @ViewBuilder private func search(_ kind: TripSetup.StayKind) -> some View {
    HStack {
      Label(copy(Self.titleKey(kind)), systemImage: Self.symbol(kind)).font(.subheadline.weight(.semibold))
        .foregroundStyle(palette.foreground)
      Spacer()
      Button(copy("tripSetup.otherStay")) { self.kind = nil; query = "" }
        .font(.subheadline.weight(.semibold)).foregroundStyle(palette.primaryText)
    }
    if searchAllowed == true {
      TripSearchField(prompt: copy(kind == .hotel ? "tripSetup.searchHotelIn" : "tripSetup.searchAddress", ["city": searchPlace]),
        text: $query, palette: palette)
        .onSubmit { if searchMessage != nil { attempt += 1 } }
    }
    if searching && results.isEmpty {
      ProgressView().frame(maxWidth: .infinity).padding(.vertical, 8)
    }
    ForEach(Array(results.enumerated()), id: \.offset) { _, place in
      Button { stay = place; query = "" } label: {
        TripRow(title: place.name, subtitle: place.area, symbol: Self.symbol(kind), palette: palette)
      }
      .buttonStyle(HomeChromePressStyle())
    }
    if let searchMessage {
      Text(copy(searchMessage)).font(.footnote).foregroundStyle(palette.muted)
    }
    if query.isEmpty || searchAllowed != true {
      if let savedCenter {
        Button {
          stay = .init(kind: kind, name: city, lat: savedCenter.latitude, lng: savedCenter.longitude)
        } label: {
          TripRow(title: copy("tripSetup.stayNearSaves"), subtitle: copy("tripSetup.stayNearSavesDetail"), symbol: "mappin.and.ellipse",
            palette: palette)
        }
        .buttonStyle(HomeChromePressStyle())
      }
      Button { pickingPin = true } label: {
        TripRow(title: copy("tripSetup.dropPin"), subtitle: copy("tripSetup.dropPinDetail"), symbol: "map", palette: palette)
      }
      .buttonStyle(HomeChromePressStyle())
    }
  }

  private func chosen(_ stay: TripSetup.Stay) -> some View {
    let shape = RoundedRectangle(cornerRadius: ShelvrStyle.Radius.option, style: .continuous)
    return VStack(alignment: .leading, spacing: 12) {
      HStack(alignment: .top, spacing: 12) {
        Image(systemName: stay.kind.map(Self.symbol) ?? "bed.double").font(.title3).foregroundStyle(palette.primaryText)
          .frame(width: 40, height: 40)
          .background(ShelvrStyle.accent.opacity(0.18), in: RoundedRectangle(cornerRadius: ShelvrStyle.Radius.tile))
          .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 2) {
          if let kind = stay.kind {
            Text(copy(Self.titleKey(kind))).font(.caption.weight(.bold)).textCase(.uppercase).foregroundStyle(palette.muted)
          }
          Text(stay.name).font(.headline).foregroundStyle(palette.foreground)
          if let area = stay.area, area != stay.name {
            Text(area).font(.subheadline).foregroundStyle(palette.muted)
          }
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      .accessibilityElement(children: .combine)
      HStack(spacing: 8) {
        Button(copy("tripSetup.changeStay")) {
          kind = stay.kind
          self.stay = nil
        }
        .buttonStyle(.bordered)
        Button(copy("tripSetup.removeStay"), role: .destructive) {
          kind = nil
          self.stay = nil
          removed?()
        }
        .buttonStyle(.bordered)
      }
      .font(.subheadline.weight(.semibold))
      .tint(palette.foreground)
      Text(copy("tripSetup.stayPrivate")).font(.footnote).foregroundStyle(palette.muted)
    }
    .padding(14)
    .background(palette.surface, in: shape)
    .overlay { shape.strokeBorder(palette.border) }
  }

  private func find() async {
    results = []
    searchMessage = nil
    let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let kind, text.count >= 2, searchAllowed == true else { return }
    searching = true
    defer { searching = false }
    do {
      try await Task.sleep(for: .milliseconds(300))
      let request = MKLocalSearch.Request()
      let place = city.isEmpty ? country ?? "" : city
      request.naturalLanguageQuery = place.isEmpty ? text : text + " " + place
      if let center = savedCenter ?? cityCenter {
        request.region = MKCoordinateRegion(center: center, latitudinalMeters: 30_000, longitudinalMeters: 30_000)
      }
      if kind == .hotel {
        request.resultTypes = .pointOfInterest
        request.pointOfInterestFilter = MKPointOfInterestFilter(including: [.hotel])
      } else {
        request.resultTypes = [.address, .pointOfInterest]
      }
      let response = try await MKLocalSearch(request: request).start()
      guard !Task.isCancelled else { return }
      results = response.mapItems.prefix(8).map { item in
        let coordinate = item.placemark.coordinate
        let address = item.placemark.title
        return .init(kind: kind, name: item.name ?? address ?? text, area: address, lat: coordinate.latitude, lng: coordinate.longitude)
      }
      if results.isEmpty { searchMessage = "tripPlanner.searchEmpty" }
    } catch {
      if !Task.isCancelled { searchMessage = PlaceSearch.outcome(error) == .none ? "tripPlanner.searchEmpty" : "placeSearch.failed" }
    }
  }

  private func locate() async {
    savedCenter = nil
    cityCenter = nil
    guard let found = await backend.tripCityCenter(city, locale: copy.locale), !Task.isCancelled else { return }
    if found.fromSaves { savedCenter = found.center } else { cityCenter = found.center }
  }

  static func titleKey(_ kind: TripSetup.StayKind) -> String {
    switch kind {
    case .hotel: "tripSetup.stayHotel"
    case .rental: "tripSetup.stayRental"
    case .friends: "tripSetup.stayFriends"
    }
  }

  private static func detailKey(_ kind: TripSetup.StayKind) -> String {
    switch kind {
    case .hotel: "tripSetup.stayHotelDetail"
    case .rental: "tripSetup.stayRentalDetail"
    case .friends: "tripSetup.stayFriendsDetail"
    }
  }

  private static func emoji(_ kind: TripSetup.StayKind) -> String {
    switch kind {
    case .hotel: "🏨"
    case .rental: "🏡"
    case .friends: "🛋️"
    }
  }

  static func symbol(_ kind: TripSetup.StayKind) -> String {
    switch kind {
    case .hotel: "bed.double.fill"
    case .rental: "house.fill"
    case .friends: "person.2.fill"
    }
  }
}

struct TripStayEditSheet: View {
  let tripID: String
  let city: String
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.dismiss) private var dismiss
  @Environment(\.palette) private var palette
  @State private var draft: TripSetup.Stay?
  @State private var busy = false
  @State private var failed = false
  @State private var removed = false
  @State private var gate = SocialOperation(placement: "trip_edit")

  init(tripID: String, city: String, current: CityTrip.Stay?) {
    self.tripID = tripID
    self.city = city
    _draft = State(initialValue: current.map { .init(kind: nil, name: $0.name, lat: $0.lat, lng: $0.lng) })
  }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 10) {
          Text(copy("tripSetup.stayTitle")).displayFont(.title).foregroundStyle(palette.foreground)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityAddTraits(.isHeader)
          TripStayPicker(city: city, stay: $draft, removed: { removed = true })
          if failed {
            Text(copy("tripPlanner.editFailed")).font(.footnote).foregroundStyle(palette.muted)
          }
        }
        .padding(20)
      }
      .disabled(busy)
      .navigationTitle(copy("tripSetup.stayTitle"))
      .toolbarTitleDisplayMode(.inline)
      .toolbar(removing: .title)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(copy("common.cancel")) { dismiss() } }
        ToolbarItem(placement: .confirmationAction) { Button(copy("common.save")) { save() }.disabled(busy) }
      }
    }
    .socialOperation(gate, failure: copy("tripPlanner.editFailed"), close: copy("common.close"))
  }

  private func save() {
    guard draft != nil || removed else { return dismiss() }
    busy = true
    failed = false
    let stay = draft
    Task {
      defer { busy = false }
      do {
        try await backend.setTripStay(tripID, stay: stay)
        Analytics.capture("trip_plan_stay_set", ["removed": stay == nil, "pinned": stay?.point != nil])
        dismiss()
      } catch {
        if SaveFailure(error) == .proRequired { return gate.askToPurchase { save() } }
        failed = true
        AccessibilityNotification.Announcement(copy("tripPlanner.editFailed")).post()
      }
    }
  }
}

extension Backend {
  func tripCityCenter(_ city: String, locale: String) async -> (center: CLLocationCoordinate2D, fromSaves: Bool)? {
    guard !city.isEmpty else { return nil }
    if let center = await savesCenter(city) { return (center, true) }
    guard let matches: [TripCityMatch] = try? await client.readOnlyAction("tripPlanner:searchTripCities", with: ["query": city, "locale": locale]),
      let point = matches.first(where: { $0.locality.localizedCaseInsensitiveCompare(city) == .orderedSame })?.location
    else { return nil }
    return (.init(latitude: point.lat, longitude: point.lng), false)
  }

  private func savesCenter(_ city: String) async -> CLLocationCoordinate2D? {
    do {
      for try await saves in citySaves(city) {
        let points = CityPlace.pins(in: saves)
        guard !points.isEmpty else { return nil }
        let count = Double(points.count)
        let base = points[0].lng
        let lng = points.map { base + remainder($0.lng - base, 360) }.reduce(0, +) / count
        return .init(latitude: points.map(\.lat).reduce(0, +) / count, longitude: remainder(lng, 360))
      }
    } catch {}
    return nil
  }

  func tripCityCountry(_ city: String, locale: String) async -> String? {
    guard !city.isEmpty,
      let matches: [TripCityMatch] = try? await client.readOnlyAction("tripPlanner:searchTripCities", with: ["query": city, "locale": locale])
    else { return nil }
    let found = matches.map { (label: $0.label, locality: $0.locality, lat: $0.location?.lat, lng: $0.location?.lng) }
    if let code = TripSetup.country(of: city, matches: found, savedNear: nil, locale: locale) { return code }
    guard let near = await savesCenter(city) else { return nil }
    return TripSetup.country(of: city, matches: found, savedNear: (near.latitude, near.longitude), locale: locale)
  }
}
