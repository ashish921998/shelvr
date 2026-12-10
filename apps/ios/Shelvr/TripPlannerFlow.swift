import CoreLocation
import MapKit
import ShelvrKit
import SwiftUI

struct TripPlannerFlow: View {
  let open: (AppLink) -> Void
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.dismiss) private var dismiss
  @State private var setup: TripSetup
  @State private var stay: TripSearchPlace?
  @State private var askingCountry = false
  @State private var choosingCountries = false
  @State private var busy = false
  @State private var message = ""
  @State private var gate = SocialOperation(placement: "plan_trip")
  @State private var request: Task<Void, Never>?
  @State private var visible = false
  @State private var opened = false

  init(city: String, listID: String?, open: @escaping (AppLink) -> Void) {
    _setup = State(initialValue: TripSetup(city: city, listID: listID, countries: TripSetup.knownCountry(city).map { [$0] } ?? []))
    self.open = open
  }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 14) {
        if !setup.answered.isEmpty { answers }
        Text(title).displayFont(.title).foregroundStyle(palette.foreground)
          .fixedSize(horizontal: false, vertical: true)
          .accessibilityAddTraits(.isHeader)
        step
        if !message.isEmpty { Text(message).font(.subheadline).foregroundStyle(palette.muted) }
      }
      .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 24)
      .frame(maxWidth: 560, alignment: .leading)
      .frame(maxWidth: .infinity)
    }
    .scrollDismissesKeyboard(.interactively)
    .background(palette.background.ignoresSafeArea())
    .safeAreaInset(edge: .bottom) { footer }
    .navigationBarBackButtonHidden(true)
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      ToolbarItem(placement: .topBarLeading) {
        Button { back() } label: { Image(systemName: "chevron.left") }
          .accessibilityLabel(copy("common.back"))
      }
      ToolbarItem(placement: .principal) { TripStepDots(count: setup.steps.count, current: setup.position, palette: palette)
        .accessibilityElement()
        .accessibilityLabel(copy("tripSetup.stepOf", ["step": (setup.position + 1).formatted(), "total": setup.steps.count.formatted()]))
      }
    }
    .disabled(busy)
    .overlay { if busy { building } }
    .animation(.snappy, value: setup.step)
    .socialOperation(gate, failure: copy("tripPlanner.editFailed"), close: copy("common.close"))
    .sheet(isPresented: $choosingCountries) {
      TripCountryPicker(title: copy("tripSetup.countries"), selected: setup.countries, limit: 12) { codes in
        choosingCountries = false
        setup.chooseCountries(codes, keepingCity: false)
        stay = nil
        if !codes.isEmpty { setup.advance() }
      }.paletteSheet()
    }
    .sheet(isPresented: $askingCountry) {
      TripCountryPicker(title: copy("tripSetup.whichCountry", ["city": setup.city]), selected: setup.countries, limit: 1) { codes in
        askingCountry = false
        guard !codes.isEmpty else { return }
        setup.chooseCountries(codes, keepingCity: true)
        if setup.step == .place { setup.advance() }
      }.paletteSheet()
    }
    .onAppear { visible = true }
    .onDisappear {
      visible = false
      request?.cancel()
      gate.dismissed()
    }
    .task {
      if !opened {
        opened = true
        Analytics.capture("trip_setup_opened", ["has_city": setup.fixedPlace, "shared": setup.listID != nil])
      }
      if setup.fixedPlace, setup.countries.isEmpty, let code = await TripCountryLookup.code(city: setup.city, at: nil) {
        setup.chooseCountries([code], keepingCity: true)
      }
    }
  }

  private var title: String {
    switch setup.step {
    case .place: copy("tripSetup.whereTitle")
    case .when: setup.city.isEmpty ? copy("plan.whenTitle") : copy("tripSetup.whenCity", ["city": setup.city])
    case .how: copy("tripSetup.howTitle")
    case .stay: copy("tripSetup.stayTitle")
    }
  }

  @ViewBuilder private var step: some View {
    switch setup.step {
    case .place:
      TripPlaceStep(choose: chooseCity) { choosingCountries = true }
    case .when:
      TripWhenStep(timing: $setup.timing)
    case .how:
      TripHowStep(setup: $setup)
    case .stay:
      TripStayStep(city: setup.city, countries: setup.countries, pins: setup.start == .blank, stay: $stay, message: $message)
    }
  }

  private var answers: some View {
    TripChipFlow(spacing: 6) {
      ForEach(setup.answered, id: \.self) { answered in
        Button { message = ""; setup.revisit(answered) } label: {
          Label(answer(answered), systemImage: "checkmark.circle.fill")
            .font(.footnote.weight(.semibold))
            .foregroundStyle(palette.foreground)
            .padding(.horizontal, 10).padding(.vertical, 6)
            .background(palette.surface, in: Capsule())
            .overlay { Capsule().strokeBorder(palette.border) }
        }
        .buttonStyle(HomeChromePressStyle())
        .accessibilityHint(copy("tripSetup.changeAnswer"))
      }
    }
  }

  private func answer(_ step: TripSetup.Step) -> String {
    switch step {
    case .place: setup.city.isEmpty ? setup.countries.map(countryName).joined(separator: ", ") : setup.city
    case .when:
      switch setup.timing {
      case let .dates(start, end):
        start.formatted(Self.day(copy.locale)) + " – " + end.formatted(Self.day(copy.locale))
      case let .days(count): copy("trip.dayCount", count: count)
      case nil: ""
      }
    case .how: copy(setup.start == .build ? "tripSetup.buildTitle" : "tripSetup.blankTitle")
    case .stay: stay?.name ?? ""
    }
  }

  private static func day(_ locale: String) -> Date.FormatStyle {
    Date.FormatStyle.dateTime.month(.abbreviated).day().locale(Locale(identifier: locale))
  }

  private var footer: some View {
    VStack(spacing: 6) {
      Button { proceed() } label: {
        Text(primaryLabel).bold().frame(maxWidth: .infinity)
      }
      .inkButton(palette)
      .disabled(!setup.canContinue || busy)
      if setup.step == .stay, stay == nil {
        Button(copy("tripSetup.decideLater")) { proceed() }
          .font(.subheadline.weight(.semibold)).foregroundStyle(palette.muted)
          .padding(.vertical, 4)
      }
    }
    .padding(.horizontal, 20).padding(.top, 10).padding(.bottom, 8)
    .frame(maxWidth: 560)
    .frame(maxWidth: .infinity)
    .background(palette.background.opacity(0.96).ignoresSafeArea())
  }

  private var primaryLabel: String {
    guard setup.isLast else { return copy("common.continue") }
    return copy(setup.start == .build ? "trip.build" : "tripSetup.createTrip")
  }

  private var building: some View {
    VStack(spacing: 12) {
      ProgressView().controlSize(.large)
      Text(copy(setup.start == .build ? "trip.buildingGroup" : "tripSetup.creating")).font(.headline)
    }
    .padding(28)
    .background(palette.surface, in: RoundedRectangle(cornerRadius: 22))
    .overlay { RoundedRectangle(cornerRadius: 22).strokeBorder(palette.border) }
  }

  private func back() {
    message = ""
    if !setup.goBack() { dismiss() }
  }

  private func chooseCity(_ name: String, _ point: CLLocationCoordinate2D?) {
    setup.chooseCity(name, country: TripSetup.knownCountry(name))
    stay = nil
    message = ""
    guard setup.countries.isEmpty else { setup.advance(); return }
    Task {
      if let code = await TripCountryLookup.code(city: name, at: point) {
        guard setup.city == name else { return }
        setup.chooseCountries([code], keepingCity: true)
        if setup.step == .place { setup.advance() }
      } else if setup.city == name { askingCountry = true }
    }
  }

  private func proceed() {
    message = ""
    if setup.step == .how, setup.start == .blank, setup.countries.isEmpty {
      askingCountry = true
      return
    }
    if setup.isLast { submit() } else { setup.advance() }
  }

  private func submit() {
    guard !busy, visible else { return }
    if setup.start == .build { gate.run { try await build() } }
    else { createBlank() }
  }

  private func build() async throws {
    guard let days = setup.dayCount else { return }
    busy = true
    defer { busy = false }
    let stayName = stay?.name ?? ""
    Analytics.capture("trip_plan_started", ["days": days, "pace": setup.pace, "interest_count": setup.interests.count,
      "dated": setup.startDate != nil, "has_stay": !stayName.isEmpty, "from": "steps"])
    do {
      let result = try await backend.planTrip(city: setup.city, days: days, pace: setup.pace, interests: setup.orderedInterests,
        start: setup.startDate.map(BlankTrip.dateKey), stay: stayName, locale: copy.locale, listID: setup.listID)
      Analytics.capture("trip_plan_made", ["days": days, "pace": setup.pace, "saves": result.saves,
        "suggested": result.suggested, "made": result.tripId != nil])
      guard !Task.isCancelled, visible else { return }
      if let id = result.tripId, let route = AppLink("/trip-plan/" + id) { open(route) }
      else { message = copy("tripPlanner.emptyResult", ["city": setup.city]) }
    } catch {
      Analytics.capture("trip_plan_failed", ["reason": PastedLink.planningFailure(error)])
      if SaveFailure(error) == .proRequired { throw error }
      if !Task.isCancelled { message = copy("errors.retrySoon") }
    }
  }

  private func createBlank() {
    guard let days = setup.dayCount else { return }
    busy = true
    let place = setup.city.isEmpty ? setup.countries.map(countryName).joined(separator: ", ") : setup.city
    let name = BlankTrip.limitedName(copy("tripPlanner.tripTitle", ["city": place]))
    request = Task {
      defer { busy = false }
      do {
        let id = try await backend.createBlankTrip(name: name, countries: setup.countries, city: setup.city, days: days,
          start: setup.startDate, stay: stay, cover: nil)
        Analytics.capture("trip_blank_created", ["days": days, "dated": setup.startDate != nil, "has_stay": stay != nil, "from": "steps"])
        if !Task.isCancelled, let link = AppLink("/trip-plan/" + id) { open(link) }
      } catch {
        guard !Task.isCancelled else { return }
        if SaveFailure(error) == .proRequired { gate.askToPurchase() }
        else { message = copy("tripPlanner.editFailed") }
      }
    }
  }

  private func countryName(_ code: String) -> String {
    Locale(identifier: copy.locale).localizedString(forRegionCode: code) ?? code
  }
}

private struct TripStepDots: View {
  let count: Int
  let current: Int
  let palette: HomeChromePalette

  var body: some View {
    HStack(spacing: 5) {
      ForEach(0..<count, id: \.self) { index in
        Capsule().fill(index <= current ? palette.ink : palette.border).frame(width: 22, height: 4)
      }
    }
  }
}

@MainActor enum TripCountryLookup {
  static func code(city: String, at point: CLLocationCoordinate2D?) async -> String? {
    if let known = TripSetup.knownCountry(city) { return known }
    let name = city.trimmingCharacters(in: .whitespacesAndNewlines)
    guard point != nil || !name.isEmpty else { return nil }
    let geocoder = CLGeocoder()
    let code: String? = await withCheckedContinuation { done in
      let finish: CLGeocodeCompletionHandler = { places, _ in done.resume(returning: places?.first?.isoCountryCode?.uppercased()) }
      if let point { geocoder.reverseGeocodeLocation(CLLocation(latitude: point.latitude, longitude: point.longitude), completionHandler: finish) }
      else { geocoder.geocodeAddressString(name, completionHandler: finish) }
    }
    withExtendedLifetime(geocoder) {}
    return code.flatMap { BlankTrip.countryCodes.contains($0) ? $0 : nil }
  }
}

struct TripChoiceCard<Extra: View>: View {
  let title: String
  let detail: String
  let symbol: String
  let selected: Bool
  let palette: HomeChromePalette
  let select: () -> Void
  @ViewBuilder var extra: Extra

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: 18)
    VStack(alignment: .leading, spacing: 12) {
      Button(action: select) {
        HStack(spacing: 12) {
          Image(systemName: symbol)
            .font(.system(size: 19, weight: .medium))
            .foregroundStyle(palette.primaryText)
            .frame(width: 40, height: 40)
            .background(palette.primaryText.opacity(0.10), in: RoundedRectangle(cornerRadius: 11))
            .accessibilityHidden(true)
          VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.headline).foregroundStyle(palette.foreground)
            Text(detail).font(.subheadline).foregroundStyle(palette.muted)
          }
          .fixedSize(horizontal: false, vertical: true)
          .frame(maxWidth: .infinity, alignment: .leading)
          if selected {
            Image(systemName: "checkmark.circle.fill").foregroundStyle(palette.ink).accessibilityHidden(true)
          }
        }
        .contentShape(Rectangle())
      }
      .buttonStyle(HomeChromePressStyle())
      .accessibilityAddTraits(selected ? .isSelected : [])
      if selected { extra }
    }
    .padding(14)
    .background(palette.surface, in: shape)
    .overlay { shape.strokeBorder(selected ? palette.ink : palette.border, lineWidth: selected ? 2 : 1) }
  }
}

extension TripChoiceCard where Extra == EmptyView {
  init(title: String, detail: String, symbol: String, selected: Bool, palette: HomeChromePalette, select: @escaping () -> Void) {
    self.init(title: title, detail: detail, symbol: symbol, selected: selected, palette: palette, select: select) { EmptyView() }
  }
}

struct TripChip: View {
  let label: String
  let selected: Bool
  let palette: HomeChromePalette
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      Text(label).font(.subheadline.weight(.semibold))
        .padding(.horizontal, 14).padding(.vertical, 8)
        .foregroundStyle(selected ? palette.onInk : palette.foreground)
        .background(selected ? palette.ink : palette.background, in: Capsule())
        .overlay { Capsule().strokeBorder(selected ? palette.ink : palette.border) }
    }
    .buttonStyle(HomeChromePressStyle())
    .accessibilityAddTraits(selected ? .isSelected : [])
  }
}

struct TripChipFlow: Layout {
  var spacing: CGFloat = 8

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let rows = arrange(width: proposal.width ?? .infinity, subviews: subviews)
    let width = rows.map { $0.width }.max() ?? 0
    let height = rows.map(\.height).reduce(0, +) + spacing * CGFloat(max(0, rows.count - 1))
    return CGSize(width: proposal.width ?? width, height: height)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    var y = bounds.minY
    for row in arrange(width: bounds.width, subviews: subviews) {
      var x = bounds.minX
      for index in row.items {
        let size = subviews[index].sizeThatFits(.unspecified)
        subviews[index].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
        x += size.width + spacing
      }
      y += row.height + spacing
    }
  }

  private struct Row { var items: [Int] = []; var width: CGFloat = 0; var height: CGFloat = 0 }

  private func arrange(width: CGFloat, subviews: Subviews) -> [Row] {
    var rows = [Row()]
    for index in subviews.indices {
      let size = subviews[index].sizeThatFits(.unspecified)
      let needed = rows[rows.count - 1].items.isEmpty ? size.width : rows[rows.count - 1].width + spacing + size.width
      if needed > width, !rows[rows.count - 1].items.isEmpty {
        rows.append(Row(items: [index], width: size.width, height: size.height))
      } else {
        rows[rows.count - 1].items.append(index)
        rows[rows.count - 1].width = needed
        rows[rows.count - 1].height = max(rows[rows.count - 1].height, size.height)
      }
    }
    return rows
  }
}
