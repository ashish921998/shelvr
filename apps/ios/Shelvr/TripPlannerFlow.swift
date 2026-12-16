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
  @State private var phase = Phase.editing
  @State private var askingCountry = false
  @State private var findingCountry = false
  @State private var choosingCountries = false
  @State private var gate = SocialOperation(placement: "plan_trip")
  @State private var request: Task<Void, Never>?
  @State private var visible = false
  @State private var savedCount: Int?
  @State private var planning = TripSetup.Submission<TripSetup.PlanRequest>()
  @State private var creating = TripSetup.Submission<TripSetup.BlankRequest>()

  enum Phase: Equatable { case editing, planning, creating, failed(String, manual: Bool = false), empty }

  init(city: String, listID: String?, start: PlanDay? = nil, include: TripInclude? = nil, open: @escaping (AppLink) -> Void) {
    _setup = State(initialValue: TripSetup(city: city, listID: listID, countries: TripSetup.knownCountry(city).map { [$0] } ?? [],
      start: start?.localDate(), include: include))
    self.open = open
  }

  var body: some View {
    Group {
      if phase == .planning {
        TripPlanningView(city: setup.city, days: setup.dayCount ?? 1, savedCount: savedCount, fromList: setup.listID != nil,
          likes: likesSummary, stay: setup.stay?.name)
      } else {
        form
      }
    }
    .background(palette.background.ignoresSafeArea())
    .navigationBarBackButtonHidden(true)
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      ToolbarItem(placement: .topBarLeading) {
        Button { back() } label: { Image(systemName: "chevron.left") }
          .accessibilityLabel(copy("common.back"))
          .disabled(busy)
      }
      ToolbarItem(placement: .principal) {
        if !busy {
          TripStepDots(count: setup.steps.count, current: setup.position, palette: palette)
            .accessibilityElement()
            .accessibilityLabel(copy("tripSetup.stepOf", ["step": (setup.position + 1).formatted(), "total": setup.steps.count.formatted()]))
        }
      }
    }
    .animation(.snappy, value: setup.step)
    .animation(.snappy, value: phase)
    .onChange(of: setup.step) { if !busy { phase = .editing } }
    .socialOperation(gate, failure: copy("tripPlanner.editFailed"), close: copy("common.close"))
    .sheet(isPresented: $choosingCountries) {
      TripCountryPicker(title: copy("tripSetup.countries"), selected: setup.countries, limit: 12) { codes in
        choosingCountries = false
        guard !codes.isEmpty else { return }
        setup.chooseCountries(codes, keepingCity: false)
        setup.advance()
      }.paletteSheet()
    }
    .sheet(isPresented: $askingCountry) {
      TripCountryPicker(title: copy("tripSetup.whichCountry", ["city": setup.city]), selected: setup.countries, limit: 1) { codes in
        askingCountry = false
        guard !codes.isEmpty else { return }
        setup.chooseCountries(codes, keepingCity: true)
        setUpMyself()
      }.paletteSheet()
    }
    .onAppear { visible = true }
    .onDisappear {
      visible = false
      request?.cancel()
      gate.dismissed()
    }
    .task(id: setup.city) {
      savedCount = nil
      guard !setup.city.isEmpty else { return }
      do { for try await saves in backend.citySaves(setup.city) {
        savedCount = CityPlace.pins(in: saves).count
        return
      } } catch {}
    }
  }

  private var busy: Bool { findingCountry || phase == .planning || phase == .creating || gate.busy }

  private var form: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 14) {
        if setup.step == .when, !setup.city.isEmpty {
          TripDestinationCard(city: setup.city, detail: savedDetail, change: setup.canChangePlace ? { setup.changePlace() } : nil)
        }
        Text(title).displayFont(.title).foregroundStyle(palette.foreground)
          .fixedSize(horizontal: false, vertical: true)
          .accessibilityAddTraits(.isHeader)
        step
      }
      .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 24)
      .frame(maxWidth: 560, alignment: .leading)
      .frame(maxWidth: .infinity)
    }
    .scrollDismissesKeyboard(.interactively)
    .safeAreaInset(edge: .bottom) { footer }
    .disabled(busy)
  }

  private var title: String {
    switch setup.step {
    case .place: copy("tripSetup.whereTitle")
    case .when: copy("plan.whenTitle")
    case .likes: copy("tripSetup.likesTitle")
    case .stay: copy("tripSetup.stayTitle")
    case .review: setup.city.isEmpty ? copy("trip.yourTripNoCity") : copy("trip.yourTrip", ["city": setup.city])
    }
  }

  @ViewBuilder private var step: some View {
    switch setup.step {
    case .place:
      TripPlaceStep(choose: chooseCity) { choosingCountries = true }
    case .when:
      TripWhenStep(setup: $setup)
    case .likes:
      TripLikesStep(setup: $setup)
    case .stay:
      Text(copy("tripSetup.stayHint")).font(.subheadline).foregroundStyle(palette.muted)
      TripStayPicker(city: setup.city, label: setup.city.isEmpty ? countryNames : nil,
        country: setup.countries.count == 1 ? countryNames : nil, stay: $setup.stay) { setup.decideStayLater() }
    case .review:
      review
    }
  }

  private var review: some View {
    VStack(alignment: .leading, spacing: 10) {
      VStack(spacing: 0) {
        TripReviewRow(label: copy("tripSetup.reviewWhere"), value: placeName, symbol: "mappin.and.ellipse",
          edit: setup.canChangePlace ? { setup.changePlace() } : nil)
        Divider().overlay(palette.border)
        TripReviewRow(label: copy("tripSetup.reviewWhen"), value: whenSummary, symbol: "calendar") { setup.revisit(.when) }
        if setup.canPlan {
          Divider().overlay(palette.border)
          TripReviewRow(label: copy("tripSetup.reviewLikes"), value: likesSummary, symbol: "heart") { setup.revisit(.likes) }
        }
        Divider().overlay(palette.border)
        TripReviewRow(label: copy("tripSetup.reviewStay"), value: setup.stay?.name ?? copy("tripSetup.addStay"),
          symbol: "bed.double", placeholder: setup.stay == nil) { setup.revisit(.stay) }
        if let include = setup.include {
          Divider().overlay(palette.border)
          TripReviewRow(label: copy("tripSetup.reviewInclude"), value: include.name, symbol: "mappin", removes: true) {
            setup.include = nil
          }
        }
      }
      .background(palette.surface, in: RoundedRectangle(cornerRadius: ShelvrStyle.Radius.card, style: .continuous))
      .overlay { RoundedRectangle(cornerRadius: ShelvrStyle.Radius.card, style: .continuous).strokeBorder(palette.border) }
      if setup.canPlan {
        Text(copy("trip.pace")).font(.caption.weight(.bold)).textCase(.uppercase).foregroundStyle(palette.muted).padding(.top, 6)
        Picker(copy("trip.pace"), selection: $setup.pace) {
          ForEach(TripSetup.paces, id: \.self) { pace in Text(copy("trip.pace\(pace.capitalized)")).tag(pace) }
        }
        .pickerStyle(.segmented)
        if let note = planNote {
          Text(note).font(.footnote).foregroundStyle(palette.muted).padding(.top, 4)
        }
      }
      outcome
    }
  }

  @ViewBuilder private var outcome: some View {
    switch phase {
    case let .failed(message, manual):
      TripOutcomeCard(message: message, retry: manual ? { setUpMyself() } : setup.canPlan ? { planForMe() } : nil,
        manual: !manual && setup.canSetUpMyself ? { setUpMyself() } : nil)
    case .empty:
      TripOutcomeCard(message: copy("tripPlanner.emptyResult", ["city": setup.city]), retry: nil,
        manual: setup.canSetUpMyself ? { setUpMyself() } : nil)
    default:
      EmptyView()
    }
  }

  @ViewBuilder private var footer: some View {
    if setup.step != .place, !(setup.step == .stay && setup.stay == nil) {
      VStack(spacing: 4) {
        if setup.step == .review {
          if setup.canPlan {
            Button { planForMe() } label: {
              Label(copy("tripSetup.planForMe"), systemImage: "sparkles").bold().frame(maxWidth: .infinity)
            }
            .inkButton(palette)
          }
          if setup.canSetUpMyself {
            Button { setUpMyself() } label: {
              Text(copy("tripSetup.setUpMyself")).font(.headline).frame(maxWidth: .infinity, minHeight: 44)
            }
            .foregroundStyle(setup.canPlan ? palette.foreground : palette.onInk)
            .modifier(TripSecondaryButton(primary: !setup.canPlan, palette: palette))
          }
        } else {
          Button { setup.advance() } label: { Text(continueLabel).bold().frame(maxWidth: .infinity) }
            .inkButton(palette)
            .disabled(!setup.canContinue)
        }
      }
      .disabled(busy)
      .padding(.horizontal, 20).padding(.top, 10).padding(.bottom, 8)
      .frame(maxWidth: 560)
      .frame(maxWidth: .infinity)
      .background(palette.background.opacity(0.96).ignoresSafeArea())
    }
  }

  private var continueLabel: String {
    setup.step == .likes && setup.interests.isEmpty ? copy("tripSetup.skipLikes") : copy("common.continue")
  }

  private var placeName: String {
    setup.city.isEmpty ? countryNames : setup.city
  }

  private var countryNames: String {
    setup.countries.map(countryName).joined(separator: ", ")
  }

  private var savedDetail: String {
    if setup.listID != nil { return copy("tripSetup.fromList") }
    guard let savedCount else { return " " }
    return savedCount > 0 ? copy("tripSetup.savedHere", count: savedCount) : copy("tripSetup.noSavesHere")
  }

  private var planNote: String? {
    guard setup.listID == nil, let savedCount else { return nil }
    return savedCount > 0 ? copy("tripSetup.planUsesSaves", count: savedCount) : copy("tripSetup.planNoSaves", ["city": setup.city])
  }

  private var whenSummary: String {
    switch setup.timing {
    case let .dates(start, end):
      let style = Date.FormatStyle.dateTime.month(.abbreviated).day().locale(Locale(identifier: copy.locale))
      return copy("tripPlanner.lengthWithDates", ["days": copy("trip.dayCount", count: setup.dayCount ?? 1),
        "dates": copy("tripPlanner.dateRange", ["start": start.formatted(style), "end": end.formatted(style)])])
    case let .days(count): return copy("trip.dayCount", count: count)
    case nil: return ""
    }
  }

  private var likesSummary: String {
    let chosen = (TripSetup.mainGroups + TripSetup.moreGroups).filter(setup.isOn)
    if chosen.isEmpty { return copy("tripSetup.likesSurprise") }
    return chosen.map { copy(TripLikesStep.key($0)) }.formatted(.list(type: .and).locale(Locale(identifier: copy.locale)))
  }

  private func back() {
    if phase != .editing, !busy { phase = .editing }
    if !setup.goBack() { dismiss() }
  }

  private func chooseCity(_ name: String, _ label: String?) {
    let country = label.flatMap { TripSetup.country(inLabel: $0, locale: copy.locale) } ?? TripSetup.knownCountry(name)
    setup.chooseCity(name, country: country)
    phase = .editing
    setup.advance()
  }

  private func planForMe() {
    guard !busy, visible, setup.canPlan else { return }
    gate.run { try await plan() }
  }

  private func plan() async throws {
    guard let days = setup.dayCount, backend.userID != nil else { return }
    guard !backend.isOffline else {
      phase = .failed(copy("errors.connection"))
      return
    }
    let operationID = planning.operationID(for: setup.planRequest)
    phase = .planning
    Analytics.capture("trip_plan_started", ["days": days, "pace": setup.pace, "interest_count": setup.planInterests.count,
      "dated": setup.startDate != nil, "has_stay": setup.stay != nil, "saved_city": (savedCount ?? 0) > 0])
    do {
      let result = try await backend.planTrip(city: setup.city, days: days, pace: setup.pace, interests: setup.planInterests,
        start: setup.startDate.map(BlankTrip.dateKey), stay: setup.stay, locale: copy.locale, listID: setup.listID,
        include: setup.include, operationID: operationID)
      Analytics.capture("trip_plan_made", ["days": days, "pace": setup.pace, "saves": result.saves,
        "suggested": result.suggested, "made": result.tripId != nil])
      if result.tripId != nil { planning.finish() }
      guard !Task.isCancelled, visible else {
        phase = .editing
        return
      }
      if let id = result.tripId, let route = AppLink("/trip-plan/" + id) {
        phase = .editing
        open(route)
      } else {
        phase = .empty
      }
    } catch {
      let reason = PastedLink.planningFailure(error)
      Analytics.capture("trip_plan_failed", ["reason": reason])
      phase = .editing
      if SaveFailure(error) == .proRequired { throw error }
      if !Task.isCancelled {
        phase = .failed(copy(reason == "rate_limited" ? "tripPlanner.rateLimited" : "tripPlanner.failed"))
      }
    }
  }

  private func setUpMyself() {
    guard !busy, visible, setup.canSetUpMyself else { return }
    if setup.countries.isEmpty {
      guard !backend.isOffline else {
        askingCountry = true
        return
      }
      findingCountry = true
      let city = setup.city
      request = Task {
        let code = await CityCountry.code(of: city, backend: backend)
        findingCountry = false
        guard !Task.isCancelled, visible, setup.step == .review, setup.city == city, setup.countries.isEmpty else { return }
        guard let code else {
          askingCountry = true
          return
        }
        setup.chooseCountries([code], keepingCity: true)
        await createBlankTrip()
      }
      return
    }
    request = Task { await createBlankTrip() }
  }

  private func createBlankTrip() async {
    guard visible, let days = setup.dayCount, !setup.countries.isEmpty else { return }
    guard !backend.isOffline else {
      phase = .failed(copy("errors.connection"), manual: true)
      return
    }
    let operationID = creating.operationID(for: setup.blankRequest)
    phase = .creating
    let name = BlankTrip.limitedName(copy("tripPlanner.tripTitle", ["city": placeName]))
    do {
      let id = try await backend.createBlankTrip(name: name, countries: setup.countries, city: setup.city, days: days,
        start: setup.startDate, stay: setup.stay, cover: nil, include: setup.include, operationID: operationID)
      creating.finish()
      Analytics.capture("trip_blank_created", ["days": days, "dated": setup.startDate != nil, "has_stay": setup.stay != nil])
      phase = .editing
      if !Task.isCancelled, visible, let link = AppLink("/trip-plan/" + id) { open(link) }
    } catch {
      phase = .editing
      guard !Task.isCancelled else { return }
      if SaveFailure(error) == .proRequired { gate.askToPurchase { await createBlankTrip() } }
      else { phase = .failed(copy("tripPlanner.editFailed"), manual: true) }
    }
  }

  private func countryName(_ code: String) -> String {
    Locale(identifier: copy.locale).localizedString(forRegionCode: code) ?? code
  }
}

private struct TripReviewRow: View {
  let label: String
  let value: String
  let symbol: String
  var placeholder = false
  var removes = false
  let edit: (() -> Void)?

  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette

  var body: some View {
    Button { edit?() } label: {
      HStack(spacing: 12) {
        Image(systemName: symbol).font(.body.weight(.medium)).foregroundStyle(palette.primaryText).frame(width: 28)
          .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 2) {
          Text(label).font(.caption.weight(.bold)).textCase(.uppercase).foregroundStyle(palette.muted)
          Text(value).font(.body.weight(placeholder ? .regular : .semibold))
            .foregroundStyle(placeholder ? palette.primaryText : palette.foreground)
            .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        if edit != nil {
          Image(systemName: removes ? "xmark" : placeholder ? "plus" : "chevron.right").font(.footnote.weight(.semibold))
            .foregroundStyle(palette.muted)
            .accessibilityHidden(true)
        }
      }
      .padding(.horizontal, 14).padding(.vertical, 12)
      .contentShape(Rectangle())
    }
    .buttonStyle(HomeChromePressStyle())
    .disabled(edit == nil)
    .accessibilityElement(children: .combine)
    .accessibilityHint(edit == nil ? "" : copy(removes ? "tripSetup.removeInclude" : "tripSetup.changeAnswer"))
  }
}

private struct TripOutcomeCard: View {
  let message: String
  let retry: (() -> Void)?
  let manual: (() -> Void)?
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      Text(message).font(.subheadline).foregroundStyle(palette.foreground).fixedSize(horizontal: false, vertical: true)
      HStack(spacing: 8) {
        if let retry { Button(copy("common.retry"), action: retry).buttonStyle(.bordered) }
        if let manual { Button(copy("tripSetup.setUpMyself"), action: manual).buttonStyle(.bordered) }
      }
      .font(.subheadline.weight(.semibold))
      .tint(palette.foreground)
    }
    .padding(14)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(ShelvrStyle.accent.opacity(0.14), in: RoundedRectangle(cornerRadius: ShelvrStyle.Radius.option, style: .continuous))
    .accessibilityElement(children: .contain)
  }
}

private struct TripSecondaryButton: ViewModifier {
  let primary: Bool
  let palette: HomeChromePalette

  func body(content: Content) -> some View {
    if primary { content.inkButton(palette) } else { content.buttonStyle(HomeChromePressStyle()) }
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
        let size = fit(subviews[index], width: bounds.width)
        subviews[index].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
        x += size.width + spacing
      }
      y += row.height + spacing
    }
  }

  private func fit(_ subview: LayoutSubview, width: CGFloat) -> CGSize {
    subview.sizeThatFits(ProposedViewSize(width: width.isFinite ? width : nil, height: nil))
  }

  private struct Row { var items: [Int] = []; var width: CGFloat = 0; var height: CGFloat = 0 }

  private func arrange(width: CGFloat, subviews: Subviews) -> [Row] {
    var rows = [Row()]
    for index in subviews.indices {
      let size = fit(subviews[index], width: width)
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

@MainActor private enum CityCountry {
  static func code(of city: String, backend: Backend) async -> String? {
    await withTaskGroup(of: String?.self) { group in
      group.addTask { await lookUp(city, backend: backend) }
      group.addTask {
        try? await Task.sleep(for: .seconds(4))
        return nil
      }
      let first = await group.next() ?? nil
      group.cancelAll()
      return first
    }
  }

  private static func lookUp(_ city: String, backend: Backend) async -> String? {
    var allowed = false
    do {
      for try await answer in backend.query("aiConsent:allowed", with: [:], as: Bool.self) {
        allowed = answer
        break
      }
    } catch { return nil }
    guard allowed, !Task.isCancelled else { return nil }
    let request = MKLocalSearch.Request()
    request.naturalLanguageQuery = city
    request.resultTypes = .address
    guard let place = try? await MKLocalSearch(request: request).start().mapItems.first?.placemark else { return nil }
    return TripSetup.lookedUpCountry(city: city, locality: place.locality, code: place.isoCountryCode)
  }
}
