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
      .background(palette.surface, in: RoundedRectangle(cornerRadius: ShelvrStyle.Radius.option))
      .overlay { RoundedRectangle(cornerRadius: ShelvrStyle.Radius.option).strokeBorder(palette.border) }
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

struct TripDestinationCard: View {
  let city: String
  let detail: String
  let change: (() -> Void)?
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: ShelvrStyle.Radius.card, style: .continuous)
    ZStack(alignment: .bottomLeading) {
      Color.secondary.opacity(0.12).overlay { LibraryCityPhoto(city: LibraryCity(named: city), height: 150, sceneryOnly: true) }
      LinearGradient(colors: [.clear, .black.opacity(0.55)], startPoint: .center, endPoint: .bottom)
      HStack(alignment: .bottom) {
        VStack(alignment: .leading, spacing: 2) {
          Text(city).font(.title2.bold()).foregroundStyle(palette.onPhoto)
          Text(detail).font(.subheadline.weight(.semibold)).foregroundStyle(palette.onPhoto.opacity(0.9))
        }
        .accessibilityElement(children: .combine)
        Spacer()
        if let change {
          Button(copy("tripSetup.changePlace"), action: change)
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(palette.foreground)
            .padding(.horizontal, 14).padding(.vertical, 8)
            .background(palette.surface, in: Capsule())
            .buttonStyle(HomeChromePressStyle())
            .accessibilityLabel(copy("tripSetup.changePlaceLabel", ["city": city]))
        }
      }
      .padding(14)
    }
    .frame(height: 150)
    .clipShape(shape)
    .overlay { shape.strokeBorder(palette.border) }
  }
}

struct TripWhenStep: View {
  @Binding var setup: TripSetup
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: ShelvrStyle.Radius.card, style: .continuous)
    VStack(alignment: .leading, spacing: 14) {
      Picker(copy("tripSetup.dates"), selection: Binding(get: { specific }, set: { $0 ? setup.useSpecificDates() : setup.useFlexibleDays() })) {
        Text(copy("tripSetup.flexible")).tag(false)
        Text(copy("tripSetup.specificDates")).tag(true)
      }
      .pickerStyle(.segmented)
      if specific {
        TripRangeCalendar(start: setup.startDate, end: end) { setup.pickDay($0) }
        Text(summary).font(.subheadline.weight(.semibold)).foregroundStyle(palette.muted)
          .frame(maxWidth: .infinity, alignment: .center)
          .accessibilityAddTraits(.updatesFrequently)
      } else {
        Text(copy("trip.howManyDays")).font(.subheadline.weight(.semibold)).foregroundStyle(palette.muted)
          .frame(maxWidth: .infinity)
        HStack(spacing: 24) {
          stepButton(-1, symbol: "minus", label: "tripPlanner.fewerDays").disabled(days <= 1)
          Text(copy("trip.dayCount", count: days)).font(.title.bold()).monospacedDigit()
            .foregroundStyle(palette.foreground).frame(minWidth: 120)
            .contentTransition(.numericText())
          stepButton(1, symbol: "plus", label: "tripPlanner.moreDays").disabled(days >= TripSetup.maxDays)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(copy("trip.howManyDays"))
        .accessibilityValue(copy("trip.dayCount", count: days))
        .accessibilityAdjustableAction { direction in
          switch direction {
          case .increment: change(1)
          case .decrement: change(-1)
          @unknown default: break
          }
        }
      }
    }
    .tint(palette.primaryText)
    .padding(14)
    .background(palette.surface, in: shape)
    .overlay { shape.strokeBorder(palette.border) }
  }

  private var specific: Bool {
    if case .days = setup.timing { false } else { true }
  }

  private var days: Int {
    if case let .days(count) = setup.timing { count } else { 3 }
  }

  private var end: Date? {
    if case let .dates(_, end) = setup.timing, !setup.pickingEnd { end } else { nil }
  }

  private var summary: String {
    guard case let .dates(start, end) = setup.timing else { return copy("tripSetup.pickStart") }
    if setup.pickingEnd { return copy("tripSetup.pickEnd") }
    let style = Date.FormatStyle.dateTime.month(.abbreviated).day().locale(Locale(identifier: copy.locale))
    return copy("tripPlanner.lengthWithDates", ["days": copy("trip.dayCount", count: setup.dayCount ?? 1),
      "dates": copy("tripPlanner.dateRange", ["start": start.formatted(style), "end": end.formatted(style)])])
  }

  private func change(_ step: Int) {
    let next = min(TripSetup.maxDays, max(1, days + step))
    withAnimation(.snappy) { setup.timing = .days(next) }
  }

  private func stepButton(_ step: Int, symbol: String, label: String) -> some View {
    Button { change(step) } label: {
      Image(systemName: symbol).font(.title3.weight(.semibold)).frame(width: 48, height: 48)
        .foregroundStyle(palette.foreground)
        .background(palette.background, in: Circle())
        .overlay { Circle().strokeBorder(palette.border) }
    }
    .buttonStyle(HomeChromePressStyle())
    .accessibilityLabel(copy(label))
  }
}

struct TripLikesStep: View {
  @Binding var setup: TripSetup
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette

  var body: some View {
    Text(copy("tripSetup.likesHint")).font(.subheadline).foregroundStyle(palette.muted)
    VStack(spacing: 10) {
      ForEach(TripSetup.mainGroups) { group in
        ShelvrChoice(title: copy(TripLikesStep.key(group)), picture: Self.picture(group), selected: setup.isOn(group)) {
          setup.toggle(group)
        }
      }
    }
    Text(copy("tripSetup.moreLikes")).font(.caption.weight(.bold)).textCase(.uppercase).foregroundStyle(palette.muted)
      .padding(.top, 4)
    TripChipFlow(spacing: 8) {
      ForEach(TripSetup.moreGroups) { group in
        TripChip(label: copy(TripLikesStep.key(group)), selected: setup.isOn(group), palette: palette) { setup.toggle(group) }
      }
    }
  }

  static func key(_ group: TripSetup.InterestGroup) -> String {
    "tripSetup.like" + group.id.prefix(1).uppercased() + group.id.dropFirst()
  }

  private static func picture(_ group: TripSetup.InterestGroup) -> String {
    switch group.id {
    case "foodCoffee": "plan-food"
    case "museumsArt": "plan-sights"
    default: "plan-walk"
    }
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
    .background(palette.surface, in: RoundedRectangle(cornerRadius: ShelvrStyle.Radius.tile))
    .overlay { RoundedRectangle(cornerRadius: ShelvrStyle.Radius.tile).strokeBorder(palette.border) }
  }
}

struct TripRow: View {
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
    .background(palette.surface, in: RoundedRectangle(cornerRadius: ShelvrStyle.Radius.tile))
    .overlay { RoundedRectangle(cornerRadius: ShelvrStyle.Radius.tile).strokeBorder(palette.border) }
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

struct TripStayPin: View {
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
        .background(palette.background, in: RoundedRectangle(cornerRadius: ShelvrStyle.Radius.card))
        .padding()
      }
      .sheetTitle(copy("tripSetup.dropPin"))
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button(copy("common.cancel")) { dismiss() } } }
    }
  }
}
