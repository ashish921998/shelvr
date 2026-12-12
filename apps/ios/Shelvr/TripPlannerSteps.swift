import MapKit
import ShelvrKit
import SwiftUI

struct TripPlaceStep: View {
  let choose: (String, String?) -> Void
  let chooseCountries: () -> Void
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @State private var query = ""
  @State private var matches = [TripCityMatch]()
  @State private var cities: [LibraryCity]?
  @State private var searchFailed = false
  @State private var citiesFailed = false
  @State private var citiesAttempt = 0

  var body: some View {
    TripSearchField(prompt: copy("tripSetup.searchCity"), text: $query, palette: palette)
    if !trimmed.isEmpty {
      ForEach(savedMatches) { city in savedRow(city) }
      ForEach(matches.filter { !sameAsSaved($0) }, id: \.label) { match in
        Button { choose(match.locality, match.label) } label: {
          TripRow(title: match.locality, subtitle: match.label, symbol: "mappin.circle.fill", palette: palette)
        }.buttonStyle(HomeChromePressStyle())
      }
      if searchFailed {
        Text(copy("errors.tryAgain")).font(.footnote).foregroundStyle(palette.muted)
      }
    } else if !saved.isEmpty {
      Text(copy("tripSetup.fromSaves")).font(.caption.weight(.bold)).textCase(.uppercase)
        .foregroundStyle(palette.muted).padding(.top, 4)
      ForEach(Array(saved.prefix(6))) { city in savedRow(city) }
    }
    if citiesFailed {
      HStack {
        Text(copy("errors.tryAgain")).font(.footnote).foregroundStyle(palette.muted)
        Spacer()
        Button(copy("common.retry")) { citiesAttempt += 1 }.font(.footnote.weight(.semibold))
      }
    }
    Button(action: chooseCountries) {
      Text(copy("tripSetup.severalCities")).font(.subheadline.weight(.semibold)).foregroundStyle(palette.primaryText)
        .frame(maxWidth: .infinity).padding(.vertical, 10)
    }
    .task(id: citiesAttempt) {
      citiesFailed = false
      do {
        for try await cities in backend.libraryCities() { self.cities = cities }
      } catch { if !Task.isCancelled { citiesFailed = self.cities == nil } }
    }
    .task(id: trimmed) {
      matches = []
      searchFailed = false
      guard trimmed.count >= 2 else { return }
      do {
        try await Task.sleep(for: .milliseconds(300))
        let found: [TripCityMatch] = try await backend.client.action("tripPlanner:searchTripCities", with: ["query": trimmed, "locale": copy.locale])
        if !Task.isCancelled { matches = found }
      } catch { if !Task.isCancelled { searchFailed = true } }
    }
  }

  private var trimmed: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

  private var saved: [LibraryCity] {
    (cities ?? []).filter { ($0.placeCount ?? 0) > 0 }.sorted { ($0.placeCount ?? 0) > ($1.placeCount ?? 0) }
  }

  private var savedMatches: [LibraryCity] {
    saved.filter { $0.city.localizedStandardContains(trimmed) }
  }

  private func sameAsSaved(_ match: TripCityMatch) -> Bool {
    savedMatches.contains { saved in
      guard saved.city.localizedCaseInsensitiveCompare(match.locality) == .orderedSame,
        let country = TripSetup.knownCountry(saved.city) else { return false }
      return TripSetup.country(inLabel: match.label, locale: copy.locale) == country
    }
  }

  private func savedRow(_ city: LibraryCity) -> some View {
    Button { choose(city.city, nil) } label: {
      TileRow(title: city.city, subtitle: city.placeCount.map { copy("homePlaces.spotCount", count: $0) }, palette: palette) {
        Color.secondary.opacity(0.12).overlay { LibraryCityPhoto(city: city) }
      } trailing: {
        Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(palette.muted)
      }
      .padding(10)
      .background(palette.surface, in: RoundedRectangle(cornerRadius: 16))
      .overlay { RoundedRectangle(cornerRadius: 16).strokeBorder(palette.border) }
      .contentShape(Rectangle())
    }.buttonStyle(HomeChromePressStyle())
  }
}

nonisolated struct TripCityMatch: Decodable, Sendable {
  struct Point: Decodable, Sendable { let lat: Double; let lng: Double }
  let label: String
  let locality: String
  let location: Point?
}

struct TripWhenStep: View {
  @Binding var timing: TripSetup.Timing?
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: 18)
    VStack(alignment: .leading, spacing: 14) {
      Picker(copy("tripSetup.dates"), selection: Binding(get: { dates != nil }, set: { switchMode($0) })) {
        Text(copy("tripSetup.flexible")).tag(false)
        Text(copy("tripSetup.specificDates")).tag(true)
      }
      .pickerStyle(.segmented)
      if let dates {
        DatePicker(copy("tripSetup.startDate"), selection: Binding(get: { dates.start }, set: { setDates($0, dates.end) }),
          in: Calendar.current.startOfDay(for: .now)..., displayedComponents: .date)
        DatePicker(copy("tripSetup.endDate"), selection: Binding(get: { dates.end }, set: { setDates(dates.start, $0) }),
          in: dates.start...TripSetup.lastDay(from: dates.start), displayedComponents: .date)
        Text(copy("trip.dayCount", count: BlankTrip.dayCount(start: dates.start, end: dates.end)))
          .font(.subheadline.weight(.semibold)).foregroundStyle(palette.muted)
      } else {
        Text(copy("trip.howManyDays")).font(.subheadline.weight(.semibold)).foregroundStyle(palette.muted)
        Picker(copy("trip.howManyDays"), selection: Binding(get: { days ?? 3 }, set: { timing = .days($0) })) {
          ForEach(1...TripSetup.maxDays, id: \.self) { count in Text(copy("trip.dayCount", count: count)).tag(count) }
        }
        .pickerStyle(.wheel)
        .frame(height: 150)
      }
    }
    .tint(palette.primaryText)
    .padding(14)
    .background(palette.surface, in: shape)
    .overlay { shape.strokeBorder(palette.border) }
  }

  private var dates: (start: Date, end: Date)? {
    if case let .dates(start, end) = timing { (start, end) } else { nil }
  }

  private var days: Int? {
    if case let .days(count) = timing { count } else { nil }
  }

  private func switchMode(_ specific: Bool) {
    if specific {
      let start = Calendar.current.startOfDay(for: .now)
      let length = max(1, days ?? 3)
      timing = .dates(start: start, end: Calendar.current.date(byAdding: .day, value: length - 1, to: start) ?? start)
    } else {
      timing = .days(dates.map { BlankTrip.dayCount(start: $0.start, end: $0.end) } ?? 3)
    }
  }

  private func setDates(_ start: Date, _ end: Date) {
    timing = .dates(start: start, end: TripSetup.clampedEnd(start: start, end: end))
  }
}

struct TripHowStep: View {
  @Binding var setup: TripSetup
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette

  var body: some View {
    if setup.canBuild {
      TripChoiceCard(title: copy("tripSetup.buildTitle"),
        detail: copy(setup.listID == nil ? "tripSetup.buildDetail" : "tripSetup.buildListDetail", ["city": setup.city]),
        symbol: "sparkles", selected: setup.start == .build, palette: palette) { setup.start = .build } extra: {
        Text(copy("trip.pace")).font(.caption.weight(.bold)).textCase(.uppercase).foregroundStyle(palette.muted)
        Picker(copy("trip.pace"), selection: $setup.pace) {
          ForEach(TripSetup.paces, id: \.self) { pace in Text(copy("trip.pace\(pace.capitalized)")).tag(pace) }
        }.pickerStyle(.segmented)
        Text(copy("tripPlanner.interests")).font(.caption.weight(.bold)).textCase(.uppercase).foregroundStyle(palette.muted)
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) {
          ForEach(TripSetup.interestOptions, id: \.self) { interest in
            TripInterestTile(label: copy("tripPlanner.interest\(interest.capitalized)"), symbol: Self.symbol(interest),
              selected: setup.interests.contains(interest), palette: palette) { setup.toggle(interest) }
          }
        }
      }
    }
    if setup.canStartBlank {
      TripChoiceCard(title: copy("tripSetup.blankTitle"), detail: copy("tripSetup.blankDetail"), symbol: "square.and.pencil",
        selected: setup.start == .blank, palette: palette) { setup.start = .blank }
    }
  }
}

extension TripHowStep {
  static func symbol(_ interest: String) -> String {
    switch interest {
    case "food": "fork.knife"
    case "coffee": "cup.and.saucer"
    case "drinks": "wineglass"
    case "culture": "building.columns"
    case "sights": "binoculars"
    case "outdoors": "leaf"
    default: "bag"
    }
  }
}

private struct TripInterestTile: View {
  let label: String
  let symbol: String
  let selected: Bool
  let palette: HomeChromePalette
  let action: () -> Void

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: 12)
    Button(action: action) {
      HStack(spacing: 8) {
        Image(systemName: symbol).font(.subheadline).frame(width: 20).accessibilityHidden(true)
        Text(label).font(.subheadline.weight(.semibold)).lineLimit(2).minimumScaleFactor(0.85)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
      .foregroundStyle(selected ? palette.onInk : palette.foreground)
      .padding(.horizontal, 10).frame(minHeight: 44)
      .background(selected ? palette.ink : palette.background, in: shape)
      .overlay { shape.strokeBorder(selected ? palette.ink : palette.border) }
      .contentShape(shape)
    }
    .buttonStyle(HomeChromePressStyle())
    .accessibilityAddTraits(selected ? .isSelected : [])
  }
}

struct TripStayStep: View {
  static let savesCentre = "saves-centre"

  let city: String
  let countries: [String]
  let pins: Bool
  @Binding var stay: TripSearchPlace?
  @Binding var message: String
  let chooseCountry: () -> Void
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @State private var query = ""
  @State private var hotels = [TripSearchPlace]()
  @State private var savedCenter: CLLocationCoordinate2D?
  @State private var cityCenter: CLLocationCoordinate2D?
  @State private var pickingPin = false

  var body: some View {
    Text(copy("tripSetup.stayHint")).font(.subheadline).foregroundStyle(palette.muted)
    if let stay {
      TripChoiceCard(title: stay.category == Self.savesCentre ? copy("tripSetup.stayNearSaves") : stay.name,
        detail: stay.category == Self.savesCentre ? copy("tripSetup.stayNearSavesDetail") : stay.area ?? copy("tripPlanner.stay"), symbol: "bed.double.fill", selected: true, palette: palette) {}
      Button(copy("tripSetup.changeStay")) { self.stay = nil }
        .font(.subheadline.weight(.semibold)).foregroundStyle(palette.primaryText)
        .frame(maxWidth: .infinity).padding(.vertical, 6)
    } else {
      if countries.isEmpty {
        TripChoiceCard(title: copy("tripSetup.searchHotel"), detail: copy("tripSetup.stayCountry", ["city": city]), symbol: "bed.double",
          selected: false, palette: palette, select: chooseCountry)
      } else {
        TripSearchField(prompt: copy("tripSetup.searchHotel"), text: $query, palette: palette)
        ForEach(Array(hotels.enumerated()), id: \.offset) { _, place in
          Button { stay = place; query = "" } label: {
            TripRow(title: place.name, subtitle: place.area, symbol: "bed.double", palette: palette)
          }.buttonStyle(HomeChromePressStyle())
        }
      }
      if query.isEmpty, pins {
        if let savedCenter {
          TripChoiceCard(title: copy("tripSetup.stayNearSaves"), detail: copy("tripSetup.stayNearSavesDetail"), symbol: "mappin.and.ellipse",
            selected: false, palette: palette) {
            stay = .init(name: city, lat: savedCenter.latitude, lng: savedCenter.longitude, category: Self.savesCentre)
          }
        }
        TripChoiceCard(title: copy("tripSetup.dropPin"), detail: copy("tripSetup.dropPinDetail"), symbol: "map",
          selected: false, palette: palette) { pickingPin = true }
      }
    }
    Color.clear.frame(height: 0)
      .task(id: query) { await search() }
      .task(id: city) { await locate() }
      .sheet(isPresented: $pickingPin) {
        TripStayPin(center: savedCenter ?? cityCenter) { place in pickingPin = false; stay = place }.paletteSheet()
      }
  }

  private func search() async {
    hotels = []
    let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
    guard text.count >= 2, !countries.isEmpty else { message = ""; return }
    do {
      try await Task.sleep(for: .milliseconds(300))
      let match = try await backend.tripStays(text, countries: countries, city: city, locale: copy.locale)
      guard !Task.isCancelled else { return }
      hotels = match.places
      message = match.places.isEmpty ? copy(match.available ? "tripPlanner.searchEmpty" : "tripPlanner.searchUnavailable") : ""
    } catch { if !Task.isCancelled { message = copy("errors.retrySoon") } }
  }

  private func locate() async {
    guard !city.isEmpty else { return }
    do {
      for try await saves in backend.citySaves(city) {
        let points = CityPlace.pins(in: saves)
        if !points.isEmpty {
          let count = Double(points.count)
          savedCenter = .init(latitude: points.map(\.lat).reduce(0, +) / count, longitude: points.map(\.lng).reduce(0, +) / count)
        } else {
          let matches: [TripCityMatch] = try await backend.client.action("tripPlanner:searchTripCities", with: ["query": city, "locale": copy.locale])
          if !Task.isCancelled, let point = matches.first(where: { $0.locality.localizedCaseInsensitiveCompare(city) == .orderedSame })?.location {
            cityCenter = .init(latitude: point.lat, longitude: point.lng)
          }
        }
        return
      }
    } catch {}
  }
}

struct TripSearchField: View {
  let prompt: String
  @Binding var text: String
  let palette: HomeChromePalette

  var body: some View {
    HStack(spacing: 8) {
      Image(systemName: "magnifyingglass").foregroundStyle(palette.muted).accessibilityHidden(true)
      TextField(prompt, text: $text).textInputAutocapitalization(.words).autocorrectionDisabled().submitLabel(.search)
      if !text.isEmpty {
        Button { text = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(palette.muted) }
          .buttonStyle(.plain)
      }
    }
    .padding(.horizontal, 14).padding(.vertical, 12)
    .background(palette.surface, in: RoundedRectangle(cornerRadius: 14))
    .overlay { RoundedRectangle(cornerRadius: 14).strokeBorder(palette.border) }
  }
}

private struct TripRow: View {
  let title: String
  let subtitle: String?
  let symbol: String
  let palette: HomeChromePalette

  var body: some View {
    HStack(spacing: 12) {
      Image(systemName: symbol).font(.title3).foregroundStyle(palette.primaryText).frame(width: 32).accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 2) {
        Text(title).font(.headline).foregroundStyle(palette.foreground)
        if let subtitle, subtitle != title { Text(subtitle).font(.caption).foregroundStyle(palette.muted) }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .padding(12)
    .background(palette.surface, in: RoundedRectangle(cornerRadius: 14))
    .overlay { RoundedRectangle(cornerRadius: 14).strokeBorder(palette.border) }
    .contentShape(Rectangle())
    .accessibilityElement(children: .combine)
  }
}

struct TripCountryPicker: View {
  let title: String
  let limit: Int
  let done: ([String]) -> Void
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @State private var chosen: [String]
  @State private var query = ""

  init(title: String, selected: [String], limit: Int, done: @escaping ([String]) -> Void) {
    self.title = title
    self.limit = limit
    self.done = done
    _chosen = State(initialValue: selected)
  }

  var body: some View {
    NavigationStack {
      PaletteList {
        if query.isEmpty, limit > 1, !chosen.isEmpty {
          Section(copy("tripSetup.countries")) { ForEach(chosen, id: \.self) { row($0) } }
        }
        Section {
          ForEach(codes, id: \.self) { row($0) }
          if codes.isEmpty { Text(copy("tripSetup.noCountries")).foregroundStyle(palette.muted) }
        }
      }
      .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: copy("tripSetup.searchCountries"))
      .sheetTitle(title)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(copy("common.cancel")) { done([]) } }
      }
      .safeAreaInset(edge: .bottom) {
        if limit > 1 {
          Button { done(chosen) } label: { Text(copy("common.done")).bold().frame(maxWidth: .infinity) }
            .inkButton(palette).disabled(chosen.isEmpty).padding()
        }
      }
    }
  }

  private var codes: [String] {
    BlankTrip.countryCodes.filter { query.isEmpty || name($0).localizedCaseInsensitiveContains(query) }
      .sorted { name($0).localizedStandardCompare(name($1)) == .orderedAscending }
  }

  private func row(_ code: String) -> some View {
    Button {
      if limit == 1 { done([code]); return }
      if chosen.contains(code) { chosen.removeAll { $0 == code } }
      else if chosen.count < limit { chosen.append(code) }
    } label: {
      HStack {
        Text(name(code)).foregroundStyle(palette.foreground)
        Spacer()
        if chosen.contains(code) { Image(systemName: "checkmark").foregroundStyle(palette.primaryText) }
      }
    }
    .accessibilityAddTraits(chosen.contains(code) ? .isSelected : [])
  }

  private func name(_ code: String) -> String {
    Locale(identifier: copy.locale).localizedString(forRegionCode: code) ?? code
  }
}

private struct TripStayPin: View {
  let center: CLLocationCoordinate2D?
  let choose: (TripSearchPlace) -> Void
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.dismiss) private var dismiss
  @State private var point: CLLocationCoordinate2D?

  var body: some View {
    NavigationStack {
      MapReader { proxy in
        Map(initialPosition: center.map { .region(MKCoordinateRegion(center: $0, latitudinalMeters: 9_000, longitudinalMeters: 9_000)) } ?? .automatic) {
          if let point { Marker(copy("tripSetup.mapPin"), coordinate: point) }
        }.onTapGesture { location in point = proxy.convert(location, from: .local) }
      }
      .safeAreaInset(edge: .top) {
        Text(copy("tripSetup.tapMap")).font(.subheadline.weight(.semibold))
          .padding(.horizontal, 14).padding(.vertical, 8)
          .background(.regularMaterial, in: Capsule())
          .padding(.top, 8)
      }
      .safeAreaInset(edge: .bottom) {
        Button {
          if let point { choose(.init(name: copy("tripSetup.mapPin"), lat: point.latitude, lng: point.longitude)) }
        } label: { Text(copy("tripSetup.usePin")).bold().frame(maxWidth: .infinity) }
        .disabled(point == nil).inkButton(palette)
        .padding(12)
        .background(palette.background, in: RoundedRectangle(cornerRadius: 22))
        .padding()
      }
      .sheetTitle(copy("tripSetup.dropPin"))
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button(copy("common.cancel")) { dismiss() } } }
    }
  }
}
