import MapKit
import ShelvrKit
import SwiftUI

struct CityDateView: View {
  private enum Failure { case failed, rateLimited, needsPro }
  private struct DayRequest: Equatable { let day: PlanDay; let attempt: Int }
  private struct SavedRequest: Equatable { let id: String?; let day: PlanDay; let attempt: Int }

  let city: String
  let listID: String?
  let open: (AppLink) -> Void
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.locale) private var locale
  @Environment(\.palette) private var palette
  @Environment(\.dynamicTypeSize) private var size
  @Environment(\.dismiss) private var dismiss
  @State private var day: PlanDay
  @State private var defaultDay: PlanDay
  @State private var minutes: Int?
  @State private var timeEdited = false
  @State private var kinds = DateKinds.loading
  @State private var ask: DateAsk?
  @State private var cache: [DateAsk: Fetched] = [:]
  @State private var result: CityDate?
  @State private var evening: Evening?
  @State private var reversed = false
  @State private var triedFirst = Set<Int>()
  @State private var triedSecond = Set<Int>()
  @State private var anchor: DateStart?
  @State private var busy = false
  @State private var failure: Failure?
  @State private var gate = SocialOperation(placement: "make_plan")
  @State private var picking = false
  @State private var hasStarts = false
  @State private var editingWhen = false
  @State private var previewing = false
  @State private var dayPlans: [SavedDatePlan]?
  @State private var plansFailed = false
  @State private var plansAttempt = 0
  @State private var saving = false
  @State private var savingDay: PlanDay?
  @State private var saveFailure: Failure?
  @State private var savedHere = Set<String>()
  @State private var openID: String?
  @State private var savedDay: PlanDay
  @State private var saved: SavedDatePlan?
  @State private var savedMissing = false
  @State private var savedFailed = false
  @State private var savedAttempt = 0
  @State private var replacing: SavedDatePlan?
  @State private var editingAsk: DateAsk?
  @State private var confirmingDelete = false
  @State private var deleteFailed = false
  @State private var cityZone: String?
  @State private var keeping: [EveningStop]?
  @State private var plannedWhen: Chosen?

  init(city: String, listID: String?, selectedDate: PlanDay?, savedID: String? = nil, firstSpot: DateStart? = nil,
    open: @escaping (AppLink) -> Void) {
    self.city = city
    self.listID = listID
    self.open = open
    let defaultDay = DateClock.defaultDay(now: .now)
    let day = selectedDate ?? defaultDay
    _day = State(initialValue: day)
    _defaultDay = State(initialValue: defaultDay)
    _savedDay = State(initialValue: day)
    _openID = State(initialValue: savedID)
    _anchor = State(initialValue: savedID == nil ? firstSpot : nil)
  }

  private var showsSaved: Bool { openID != nil && replacing == nil }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: ShelvrStyle.Space.screen) {
        if showsSaved { savedContent } else { planContent }
      }
      .padding(.horizontal, ShelvrStyle.Space.screen)
      .padding(.bottom, ShelvrStyle.Space.screen)
    }
    .background(palette.background.ignoresSafeArea())
    .navigationTitle(city)
    .navigationBarTitleDisplayMode(.inline)
    .safeAreaInset(edge: .bottom) { actionBar }
    .task(id: city) {
      guard listID == nil else { kinds = .all; return }
      await DateKinds.watch(backend.dateKinds(city: city)) { kinds = $0 }
    }
    .task(id: DayRequest(day: day, attempt: plansAttempt)) {
      dayPlans = nil
      plansFailed = false
      do {
        for try await plans in backend.savedDatePlans(from: day, to: day) {
          let first = dayPlans == nil
          try Task.checkCancellation()
          let scoped = plans.filter { $0.listId == listID && PassportSection.cityKey($0.city) == PassportSection.cityKey(city) }
          dayPlans = scoped
          savedHere.subtract(scoped.map { saveKey($0.evening, at: $0.time?.minute, on: day) })
          if first { matchSavedOrder() }
        }
      }
      catch { if !Task.isCancelled { plansFailed = true } }
    }
    .task(id: SavedRequest(id: openID, day: savedDay, attempt: savedAttempt)) {
      guard let openID else { return }
      savedFailed = false
      savedMissing = false
      do {
        for try await plans in backend.savedDatePlans(from: savedDay, to: savedDay) {
          try Task.checkCancellation()
          saved = plans.first { $0._id == openID && $0.listId == listID }
          savedMissing = saved == nil
          if !timeEdited { minutes = saved?.time?.minute }
        }
      } catch { if !Task.isCancelled { savedFailed = true } }
    }
    .task(id: city) { cityZone = await CityClock.zone(of: city, backend: backend) }
    .onChange(of: kinds, initial: true) {
      startIfReady()
      if replacing != nil, result == nil, failure == nil { Task { await refresh() } }
    }
    .onChange(of: day) { if !timeEdited, !showsSaved, let result { minutes = DateClock.suggestedStart(kind: result.kind, on: day, now: .now) } }
    .onChange(of: matchedMinute) {
      if !timeEdited, !showsSaved, replacing == nil, let result {
        minutes = matchedMinute ?? DateClock.suggestedStart(kind: result.kind, on: day, now: .now)
      }
    }
    .socialOperation(gate, failure: copy("datePlan.failed"), close: copy("common.close"))
    .sheet(isPresented: $picking) {
      DateFirstSpotSheet(city: city, listID: listID) { spot in
        anchor = spot
        if ask == nil { ask = .surprise }
        Task { await refresh() }
      }
    }
    .sheet(isPresented: $editingWhen, onDismiss: planAgain) { DateWhenSheet(day: $day, minutes: $minutes, city: city) { timeEdited = true } }
    .sheet(isPresented: $previewing) { DateInviteSheet(text: inviteText) }
    .alert(copy("errors.tryAgain"), isPresented: $deleteFailed) { Button(copy("common.close")) {} }
  }


  @ViewBuilder private var planContent: some View {
    if kinds == .only([]) && anchor == nil && replacing == nil {
      cover(DateLook(titleKey: "homePlaces.planDate", cover: "plan-dinner"))
      ContentUnavailableView {
        Label { Text(copy("datePlan.noAnchorTitle")) } icon: { ClayArtwork(icon: .date, side: ShelvrStyle.tileSide) }
      } description: { Text(copy("datePlan.needsSaves", ["city": city])) } actions: {
        if hasStarts { Button(copy("datePlan.pickFirst")) { picking = true }.inkButton(palette) }
        if let link = AppLink("/add-spots") {
          if hasStarts { Button(copy("addSheet.title")) { open(link) } }
          else { Button(copy("addSheet.title")) { open(link) }.inkButton(palette) }
        }
      }
      .task(id: city) {
        do { for try await starts in backend.dateStarts(city: city, listID: listID) { hasStarts = !starts.isEmpty } }
        catch {}
      }
    } else {
      cover(look)
      if anchor == nil { chips }
      stopsSection
      VStack(alignment: .leading, spacing: ShelvrStyle.Space.related) {
        whenRow
        if minutes != nil { Text(copy("datePlan.timeNote", ["city": city])).font(.footnote).foregroundStyle(palette.muted) }
      }
      if let result, let evening, let stops = result.stops(evening, reversed: reversed), failure == nil {
        DateEveningMap(stops: stops.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lng) }, names: stops.map(\.name))
          .id(stops.map(\.name))
        if anchor == nil { pickFirstButton }
      }
    }
  }

  private var look: DateLook {
    if let result, let evening, result.stops(evening, reversed: false) != nil { return result.look(evening) }
    switch ask {
    case .lowkey: return DateLook(titleKey: "datePlan.titleWalk", cover: "plan-coffee")
    case .surprise: return DateLook(titleKey: "datePlan.surprise", cover: "plan-drinks")
    default: return DateLook(titleKey: "datePlan.titleDinner", cover: "plan-dinner")
    }
  }

  private func cover(_ look: DateLook) -> some View {
    VStack(alignment: .leading, spacing: ShelvrStyle.Space.related) {
      Color.clear
        .frame(height: size.isAccessibilitySize ? 96 : 140)
        .overlay { FirstRunPicture(name: look.cover, ext: "jpg").scaledToFill() }
        .clipShape(.rect(cornerRadius: ShelvrStyle.Radius.story, style: .continuous))
        .accessibilityHidden(true)
      Text(copy(look.titleKey)).displayFont(.title).foregroundStyle(palette.foreground)
        .accessibilityAddTraits(.isHeader)
    }
    .padding(.top, ShelvrStyle.Space.related)
  }

  private var chips: some View {
    let options = DateAsk.allCases.filter { $0 != .surprise || kinds == .loading || kinds.offers("surprise") }
    return ViewThatFits(in: .horizontal) {
      HStack(spacing: ShelvrStyle.Space.related) { ForEach(options, id: \.self, content: chip) }
      VStack(alignment: .leading, spacing: ShelvrStyle.Space.related) { ForEach(options, id: \.self, content: chip) }
    }
  }

  private func chip(_ option: DateAsk) -> some View {
    let selected = ask == option
    let symbol = switch option { case .classic: "fork.knife"; case .lowkey: "cup.and.saucer.fill"; case .surprise: "sparkles" }
    return Button { choose(option) } label: {
      Label(copy(option.titleKey), systemImage: symbol)
        .font(.subheadline.bold()).lineLimit(1)
        .padding(.horizontal, ShelvrStyle.Space.row)
        .frame(minHeight: ShelvrStyle.hitTarget)
        .foregroundStyle(selected ? palette.onInk : palette.foreground)
        .background(selected ? palette.ink : palette.surface, in: Capsule())
        .overlay { Capsule().strokeBorder(selected ? palette.ink : palette.border) }
        .opacity(kinds != .loading && !kinds.offers(option.rawValue) ? 0.5 : 1)
        .contentShape(Capsule())
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(selected ? .isSelected : [])
  }

  private var whenRow: some View {
    let shape = RoundedRectangle(cornerRadius: ShelvrStyle.Radius.action, style: .continuous)
    let time = minutes.map { TripTimeText.clock($0, locale: locale) }
    return Button { editingWhen = true } label: {
      HStack(spacing: ShelvrStyle.Space.row) {
        Image(systemName: "calendar").font(.title3).foregroundStyle(palette.primaryText).accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 2) {
          Text(dayText).font(.headline).foregroundStyle(palette.foreground)
          Text(time ?? copy("datePlan.addTime")).font(.subheadline).foregroundStyle(palette.muted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        Text(copy("datePlan.change")).font(.subheadline.bold()).foregroundStyle(palette.primaryText)
      }
      .padding(ShelvrStyle.Space.inset)
      .background { shape.fill(palette.surface) }
      .overlay { shape.strokeBorder(palette.border) }
      .contentShape(shape)
    }
    .buttonStyle(HomeChromePressStyle())
    .accessibilityLabel(Text("\(copy("datePlan.when")): \(dayText), \(time ?? copy("datePlan.addTime"))"))
    .accessibilityHint(Text(copy("datePlan.change")))
  }

  @ViewBuilder private var stopsSection: some View {
    if let failure {
      message(failure == .rateLimited ? copy("datePlan.rateLimited") : copy(failure == .needsPro ? "plan.failedTitle" : "datePlan.failed"),
        symbol: "exclamationmark.triangle") {
        Button(copy("common.retry")) { self.failure = nil; Task { await refresh() } }.inkButton(palette)
      }
    } else if let result, let evening, let stops = result.stops(evening, reversed: reversed) {
      stopsHeader(result, evening)
      ForEach(Array(stops.enumerated()), id: \.offset) { position, stop in
        stopCard(result, evening, stop: stop, position: position)
      }
    } else if let result {
      let noPair = result.status == "no_pair"
      message(copy(anchor != nil ? "datePlan.tryAnotherFirst" : noPair ? "datePlan.noPairTitle" : "datePlan.noAnchorTitle"),
        detail: copy(anchor != nil ? "datePlan.firstUnavailable" : noPair ? "datePlan.noPairBody"
          : result.kind == "classic" ? "datePlan.noAnchorClassic" : "datePlan.noAnchorLowkey", ["city": city]),
        symbol: "mappin.slash") {
        if anchor != nil {
          Button(copy("datePlan.pickFirst")) { picking = true }.inkButton(palette)
          Button(copy("datePlan.unlockFirst")) { unlock() }
        }
      }
    } else if let ask, kinds != .loading, !kinds.offers(ask.rawValue), anchor == nil {
      message(copy("datePlan.noAnchorTitle"), detail: copy(ask == .lowkey ? "datePlan.noAnchorLowkey" : "datePlan.noAnchorClassic", ["city": city]),
        symbol: "mappin.slash") { EmptyView() }
    } else {
      HStack(spacing: ShelvrStyle.Space.related) {
        ProgressView()
        Text(copy("datePlan.planning")).font(.headline).foregroundStyle(palette.foreground)
      }
      .accessibilityElement(children: .combine)
      DateStopPlaceholder()
      DateStopPlaceholder()
    }
  }

  private func stopsHeader(_ result: CityDate, _ evening: Evening) -> some View {
    let layout = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: ShelvrStyle.Space.related))
      : AnyLayout(HStackLayout())
    return layout {
      Text(copy("datePlan.twoStops")).font(.title3.bold()).foregroundStyle(palette.foreground).accessibilityAddTraits(.isHeader)
      if !size.isAccessibilitySize { Spacer() }
      if anchor != nil {
        Button(copy("datePlan.unlockFirst")) { unlock() }.font(.subheadline.bold()).tint(palette.primaryText)
      } else if result.canReverse(evening) {
        Button { reversed.toggle() } label: { Label(copy("datePlan.reverse"), systemImage: "arrow.up.arrow.down") }
          .font(.subheadline.bold()).tint(palette.primaryText)
      }
    }
  }

  private func stopCard(_ result: CityDate, _ current: Evening, stop: EveningStop, position: Int) -> some View {
    let first = CityDate.firstSlot(at: position, reversed: reversed)
    let next = result.swap(current, first: first, tried: first ? triedFirst : triedSecond)
    let canSwap = next != nil && !(first && anchor != nil)
    return DateStopCard(number: position + 1, name: stop.name, detail: stop.why ?? stop.area, source: sourceLabel(stop, first: first),
      kind: stop.placeKind(dateKind: result.kind), emoji: stop.artwork(dateKind: result.kind),
      point: .init(latitude: stop.lat, longitude: stop.lng),
      swapLabel: copy("datePlan.changeFor", ["name": stop.name]),
      swap: canSwap ? { swap(result, current, first: first, from: first ? current.first : current.second, to: next) } : nil) {
      Analytics.capture("date_plan_stop_opened", ["source": stop.source, "action": "maps"])
      openInMaps(stop.name, lat: stop.lat, lng: stop.lng)
    }
  }

  private func sourceLabel(_ stop: EveningStop, first: Bool) -> String? {
    if first && anchor != nil { return copy("goOut.yourPick") }
    switch stop.source {
    case "save": return copy("share.savedFragment")
    case "list": return copy("datePlan.fromList")
    case "suggested", "catalog": return copy("firstPlan.suggested")
    default: return nil
    }
  }

  private var pickFirstButton: some View {
    Button { picking = true } label: {
      Label(copy("datePlan.pickFirst"), systemImage: "mappin.and.ellipse").font(.subheadline.bold())
        .frame(maxWidth: .infinity, minHeight: ShelvrStyle.hitTarget)
    }
    .buttonStyle(.bordered).buttonBorderShape(.capsule).tint(palette.primaryText)
  }

  private func message(_ title: String, detail: String? = nil, symbol: String, @ViewBuilder actions: () -> some View) -> some View {
    VStack(spacing: ShelvrStyle.Space.row) {
      Image(systemName: symbol).font(.title).foregroundStyle(palette.muted).accessibilityHidden(true)
      Text(title).font(.headline).foregroundStyle(palette.foreground).multilineTextAlignment(.center)
      if let detail { Text(detail).font(.subheadline).foregroundStyle(palette.muted).multilineTextAlignment(.center) }
      actions()
    }
    .frame(maxWidth: .infinity)
    .padding(ShelvrStyle.Space.focus)
    .background(palette.surface, in: RoundedRectangle(cornerRadius: ShelvrStyle.Radius.card, style: .continuous))
    .accessibilityElement(children: .contain)
  }


  @ViewBuilder private var savedContent: some View {
    if let saved {
      if let look = saved.look { cover(look) }
      VStack(alignment: .leading, spacing: ShelvrStyle.Space.related) {
        whenRow
        if minutes != nil { Text(copy("datePlan.timeNote", ["city": city])).font(.footnote).foregroundStyle(palette.muted) }
      }
      Text(copy("datePlan.twoStops")).font(.title3.bold()).foregroundStyle(palette.foreground).accessibilityAddTraits(.isHeader)
      ForEach(Array(saved.evening.enumerated()), id: \.offset) { position, stop in
        DateStopCard(number: position + 1, name: stop.name, detail: stop.area, source: stop.itemId == nil ? nil : copy("share.savedFragment"),
          kind: stop.placeKind(dateKind: saved.kind), emoji: stop.artwork(dateKind: saved.kind),
          point: .init(latitude: stop.lat, longitude: stop.lng)) {
          openInMaps(stop.name, lat: stop.lat, lng: stop.lng)
        }
      }
      DateEveningMap(stops: saved.stops.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lng) }, names: saved.stops.map(\.name))
    } else if savedMissing {
      message(copy("datePlan.savedGone"), symbol: "calendar.badge.exclamationmark") {
        Button(copy("goOut.viewCalendar")) { open(.calendar(savedDay, city: city)) }.inkButton(palette)
      }
      .padding(.top, ShelvrStyle.Space.focus)
    } else if savedFailed {
      message(copy("errors.tryAgain"), symbol: "wifi.exclamationmark") {
        Button(copy("common.retry")) { savedAttempt += 1 }.inkButton(palette)
      }
      .padding(.top, ShelvrStyle.Space.focus)
    } else {
      ProgressView().frame(maxWidth: .infinity).padding(.top, ShelvrStyle.Space.focus)
    }
  }


  @ViewBuilder private var actionBar: some View {
    if let bar = actionButtons {
      VStack(spacing: ShelvrStyle.Space.related) { bar }
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .padding(.horizontal, ShelvrStyle.Space.screen)
        .padding(.vertical, ShelvrStyle.Space.row)
        .background(palette.background.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Divider().overlay(palette.border) }
    }
  }

  private var actionButtons: AnyView? {
    if showsSaved {
      guard let saved else { return nil }
      return AnyView(savedActions(saved))
    }
    guard let stops = shownStops else { return nil }
    return AnyView(planActions(stops))
  }

  private var shownStops: [EveningStop]? {
    guard failure == nil, let result, let evening else { return nil }
    return result.stops(evening, reversed: reversed)
  }

  private var matchingPlans: [SavedDatePlan]? {
    dayPlans?.filter { $0.kind == nil || $0.kind == result?.kind }
  }

  @ViewBuilder private func planActions(_ stops: [EveningStop]) -> some View {
    let match = timeEdited ? matchingPlans?.plan(holding: stops, at: minutes) : matchingPlans?.first { $0.matches(stops) }
    let alreadySaved = replacing == nil && (match != nil || savedHere.contains(saveKey(stops, at: minutes, on: day)))
    if let match, match.id == replacing?.id, match.kind == result?.kind {
      Button(copy("common.done")) { finishEdit(at: match.id, on: day) }.buttonStyle(ShelvrPrimaryStyle(compact: true))
    } else if alreadySaved {
      let saved = Label(copy("datePlan.savedToDay", ["day": shortDay]), systemImage: "checkmark.circle.fill")
        .font(.headline).foregroundStyle(palette.primaryText)
      let calendar = Button(copy("goOut.viewCalendar")) { open(.calendar(day, city: city)) }.font(.subheadline.bold()).tint(palette.primaryText)
      ViewThatFits(in: .horizontal) {
        HStack(spacing: ShelvrStyle.Space.row) { saved.fixedSize(); Spacer(minLength: 0); calendar.fixedSize() }
        VStack(alignment: .leading, spacing: ShelvrStyle.Space.related) { saved; calendar }
      }
      .frame(maxWidth: .infinity, minHeight: ShelvrStyle.hitTarget, alignment: .leading)
    } else if plansFailed {
      Button(copy("common.retry")) { plansAttempt += 1 }.buttonStyle(ShelvrPrimaryStyle(compact: true))
    } else {
      let kind = result?.kind
      Button { Task { await save(stops, kind: kind) } } label: {
        if saving { ProgressView().tint(palette.onInk) } else { Text(copy("datePlan.saveToDay", ["day": shortDay])) }
      }
      .accessibilityLabel(copy("datePlan.saveToDay", ["day": short(savingDay ?? day)]))
      .buttonStyle(ShelvrPrimaryStyle(compact: true))
      .disabled(saving || dayPlans == nil)
    }
    if alreadySaved {
      inviteButton
    } else {
      Button { previewing = true } label: {
        Label(copy("datePlan.inviteDate"), systemImage: "square.and.arrow.up").font(.subheadline.bold())
          .frame(maxWidth: .infinity, minHeight: ShelvrStyle.hitTarget)
      }
      .buttonStyle(.bordered).buttonBorderShape(.capsule).tint(palette.primaryText)
    }
    if let saveFailure {
      Text(copy(saveFailure == .rateLimited ? "datePlan.rateLimited" : "datePlan.saveFailed"))
        .font(.footnote).foregroundStyle(palette.danger)
    }
  }

  private var inviteButton: some View {
    Button { previewing = true } label: { Label(copy("datePlan.inviteDate"), systemImage: "square.and.arrow.up") }
      .buttonStyle(ShelvrPrimaryStyle(compact: true))
  }

  @ViewBuilder private func savedActions(_ saved: SavedDatePlan) -> some View {
    if savingDay != nil || day != savedDay || (timeEdited && minutes != saved.time?.minute) {
      Button { Task { await move(saved) } } label: {
        if saving { ProgressView().tint(palette.onInk) }
        else { Text(day != savedDay ? copy("datePlan.moveToDay", ["day": shortDay]) : copy("common.save")) }
      }
      .accessibilityLabel((savingDay ?? day) != savedDay ? copy("datePlan.moveToDay", ["day": short(savingDay ?? day)]) : copy("common.save"))
      .buttonStyle(ShelvrPrimaryStyle(compact: true))
      .disabled(saving)
    } else {
      inviteButton
    }
    HStack(spacing: ShelvrStyle.Space.related) {
      Button { edit(saved) } label: {
        Label(copy("datePlan.edit"), systemImage: "pencil").font(.subheadline.bold())
          .frame(maxWidth: .infinity, minHeight: ShelvrStyle.hitTarget)
      }
      .tint(palette.primaryText)
      Button(role: .destructive) { confirmingDelete = true } label: {
        Label(copy("common.delete"), systemImage: "trash").font(.subheadline.bold())
          .frame(maxWidth: .infinity, minHeight: ShelvrStyle.hitTarget)
      }
      .tint(palette.danger)
      .confirmationDialog(copy("common.delete"), isPresented: $confirmingDelete, titleVisibility: .visible) {
        Button(copy("common.delete"), role: .destructive) { Task { await deleteSaved() } }
        Button(copy("common.cancel"), role: .cancel) {}
      } message: { Text(copy("tripPlanner.deleteBody")) }
    }
    .buttonStyle(.bordered).buttonBorderShape(.capsule)
    .disabled(saving)
    if let saveFailure {
      Text(copy(saveFailure == .rateLimited ? "datePlan.rateLimited" : "datePlan.saveFailed"))
        .font(.footnote).foregroundStyle(palette.danger)
    }
  }


  private var dayText: String { day.formatted(.dateTime.weekday(.wide).month(.wide).day().locale(locale)) }
  private var shortDay: String { short(day) }
  private func short(_ day: PlanDay) -> String { day.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day().locale(locale)) }

  private var inviteText: String {
    let when = [dayText, minutes.map { TripTimeText.clock($0, locale: locale) }].compactMap { $0 }.joined(separator: " · ")
    let names = showsSaved ? saved?.stops.map(\.name) ?? [] : shownStops?.map(\.name) ?? []
    return DateInvite.message(copy: copy, city: city, when: when, stops: names)
  }

  private func saveKey(_ stops: [EveningStop], at minute: Int?, on day: PlanDay) -> String {
    day.key + (minute.map { "@\($0)" } ?? "") + stops.map { "\($0.lat),\($0.lng),\($0.appleId ?? $0.name)" }.joined(separator: ";")
  }


  private func startIfReady() {
    guard ask == nil, openID == nil, kinds != .loading else { return }
    ask = DateAsk.suggested(by: kinds, day: day, now: .now) ?? (anchor == nil ? nil : .surprise)
    if ask != nil { Task { await refresh() } }
  }

  private func choose(_ option: DateAsk) {
    guard ask != option else { return }
    ask = option
    failure = nil
    if let cached = cached(option) { show(cached) }
    else {
      result = nil; evening = nil
      Task { await refresh() }
    }
  }

  private func unlock() {
    anchor = nil
    failure = nil
    result = nil; evening = nil
    if let ask, let cached = cached(ask) { show(cached) } else { Task { await refresh() } }
  }

  private func held(_ fetched: CityDate) -> CityDate? {
    guard let replacing, ask == editingAsk, anchor == nil || anchor == replacing.firstSpot else { return nil }
    return fetched.holding(replacing)
  }

  private func show(_ fetched: CityDate) {
    let held = held(fetched)
    let plan = held ?? fetched
    plannedWhen = chosenWhen
    result = plan
    let kept = keeping.flatMap { plan.evening(keeping: $0) }
    evening = kept ?? plan.evenings.first
    reversed = kept.map { keeping?.first?.slot == "second" && !plan.keepsOrder($0) }
      ?? (held != nil && replacing?.startsWithSecond == true)
    keeping = nil
    triedFirst = []; triedSecond = []
    if held == nil { matchSavedOrder() }
    if !timeEdited { minutes = matchedMinute ?? DateClock.suggestedStart(kind: plan.kind, on: day, now: .now) }
  }

  private var matchedMinute: Int?? {
    guard !showsSaved, replacing == nil, let stops = shownStops else { return nil }
    let match = matchingPlans?.first { $0.matches(stops) } ?? matchingPlans?.first { $0.hasSamePlaces(stops) }
    return match.map { $0.time?.minute }
  }

  private func chosenTime(keeping plan: SavedDatePlan?) -> SavedDateTime? {
    minutes.map { SavedDateTime(minute: $0, timeZone: plan?.time?.timeZone ?? cityZone) }
  }

  private func matchSavedOrder() {
    guard let stops = shownStops, matchingPlans?.holdsOtherOrder(of: stops, firstLocked: anchor != nil) == true else { return }
    reversed.toggle()
  }

  private func swap(_ date: CityDate, _ current: Evening, first: Bool, from index: Int, to next: Evening?) {
    guard let next else { return }
    if first { triedFirst = date.nextRound(triedFirst, from: index, to: next.first); triedSecond = [] }
    else { triedSecond = date.nextRound(triedSecond, from: index, to: next.second); triedFirst = [] }
    Analytics.capture("date_plan_swapped", ["slot": first ? "first" : "second", "swapped": true])
    evening = next
    if date.keepsOrder(next) { reversed = false }
  }

  private struct Chosen: Equatable { let day: PlanDay; let minutes: Int? }
  private var chosenWhen: Chosen { Chosen(day: day, minutes: timeEdited ? minutes : nil) }

  private struct Fetched { let plan: CityDate; let chosen: Chosen }

  private func cached(_ ask: DateAsk) -> CityDate? {
    guard let fetched = cache[ask], fetched.plan.dependsOnTime != true || fetched.chosen == chosenWhen else { return nil }
    return fetched.plan
  }

  private func planAgain() {
    guard listID == nil, !showsSaved, let result, result.dependsOnTime == true, plannedWhen != chosenWhen else { return }
    keeping = shownStops
    self.result = nil; evening = nil
    Task { await refresh() }
  }

  private func refresh() async {
    if result == nil, anchor == nil, let ask, kinds != .loading, !kinds.offers(ask.rawValue),
      let held = held(.empty(city: city, kind: ask == .lowkey ? "lowkey" : "classic")) { show(held) }
    guard !busy else { return }
    busy = true
    defer { busy = false }
    while let ask, anchor != nil || cached(ask) == nil, anchor != nil || kinds.offers(ask.rawValue) {
      let asked = (ask, anchor)
      let outdated = await fetch(ask, anchor: anchor)
      if self.ask == asked.0 && self.anchor == asked.1 && !outdated { break }
    }
  }

  private func fetch(_ ask: DateAsk, anchor: DateStart?) async -> Bool {
    guard let owner = backend.userID else { return false }
    let chosen = chosenWhen
    let when = DateWhen(day: day, chosen: minutes, timeEdited: timeEdited, now: .now)
    let session = backend.sessionGeneration
    failure = nil
    if anchor != nil { result = nil; evening = nil }
    Analytics.capture("date_plan_started", ["kind": ask.rawValue])
    do {
      let plan = try await backend.planDate(city: city, kind: ask.rawValue, locale: copy.locale, listID: listID, firstSpot: anchor, when: when)
      guard backend.userID == owner, backend.sessionGeneration == session else { return false }
      Analytics.capture("date_plan_made", ["kind": plan.kind, "asked": ask.rawValue, "status": plan.status, "evenings": plan.evenings.count,
        "suggested": plan.stops.filter { $0.source == "suggested" }.count, "catalog": plan.stops.filter { $0.source == "catalog" }.count])
      if listID == nil, plan.dependsOnTime == true, chosen != chosenWhen { return true }
      if anchor == nil { cache[ask] = Fetched(plan: plan, chosen: chosen) }
      if self.ask == ask && self.anchor == anchor { show(plan) }
    } catch {
      guard backend.userID == owner, backend.sessionGeneration == session else { return false }
      let reason = PastedLink.planningFailure(error)
      Analytics.capture("date_plan_failed", ["reason": reason])
      guard self.ask == ask && self.anchor == anchor else { return false }
      switch reason {
      case "pro_required":
        failure = .needsPro
        gate.askToPurchase { failure = nil; await refresh() }
      case "rate_limited": failure = .rateLimited
      default: failure = .failed
      }
    }
    return false
  }

  private func save(_ stops: [EveningStop], kind: String?, canOffer: Bool = true) async {
    guard !saving, let owner = backend.userID, let kind else { return }
    let session = backend.sessionGeneration
    let day = day
    let replaced = replacing ?? matchingPlans?.planToReplace(with: stops, at: minutes)
    let time = chosenTime(keeping: replaced)
    let editing = replacing != nil
    saving = true
    savingDay = day
    saveFailure = nil
    defer { saving = false; savingDay = nil }
    do {
      let id = try await backend.saveDatePlan(city: city, day: day, stops: stops, kind: kind, listID: listID, time: time,
        replacing: replaced)
      guard backend.userID == owner, backend.sessionGeneration == session else { return }
      Analytics.capture("date_plan_saved", ["kind": kind, "stops": stops.count, "day_chosen": day != defaultDay])
      if let replaced { savedHere.remove(saveKey(replaced.evening, at: replaced.time?.minute, on: day)) }
      if !editing { savedHere.insert(saveKey(stops, at: time?.minute, on: day)) }
      if editing { finishEdit(at: id, on: day) }
    } catch {
      guard backend.userID == owner, backend.sessionGeneration == session else { return }
      let reason = PastedLink.planningFailure(error)
      Analytics.capture("date_plan_save_failed", ["reason": reason])
      if canOffer, reason == "pro_required" { gate.askToPurchase { await save(stops, kind: kind, canOffer: false) } }
      else { saveFailure = reason == "rate_limited" ? .rateLimited : .failed }
    }
  }

  private func move(_ plan: SavedDatePlan, canOffer: Bool = true) async {
    guard !saving, let owner = backend.userID else { return }
    let session = backend.sessionGeneration
    let target = day
    let time = timeEdited ? chosenTime(keeping: plan) : nil
    saving = true
    savingDay = target
    saveFailure = nil
    defer { saving = false; savingDay = nil }
    do {
      let id = try await backend.moveDatePlan(plan, day: target, time: time)
      guard backend.userID == owner, backend.sessionGeneration == session else { return }
      saved = nil
      savedDay = target
      openID = id
      minutes = nil
      timeEdited = false
    } catch {
      guard backend.userID == owner, backend.sessionGeneration == session else { return }
      let reason = PastedLink.planningFailure(error)
      Analytics.capture("date_plan_save_failed", ["reason": reason])
      if canOffer, reason == "pro_required" { gate.askToPurchase { await move(plan, canOffer: false) } }
      else { saveFailure = reason == "rate_limited" ? .rateLimited : .failed }
    }
  }

  private func edit(_ plan: SavedDatePlan) {
    replacing = plan
    timeEdited = true
    saveFailure = nil
    anchor = plan.firstSpot
    result = nil; evening = nil
    ask = plan.kind.flatMap(DateAsk.init(rawValue:)) ?? DateAsk.suggested(by: kinds, day: day, now: .now) ?? .surprise
    editingAsk = ask
    if anchor == nil, let ask, let cached = cached(ask) { show(cached) } else { Task { await refresh() } }
  }

  private func finishEdit(at id: String, on day: PlanDay) {
    replacing = nil
    minutes = nil
    timeEdited = false
    anchor = nil
    result = nil; evening = nil
    if id != openID || day != savedDay { saved = nil }
    minutes = saved?.time?.minute
    savedDay = day
    openID = id
  }

  private func deleteSaved() async {
    guard let saved else { return }
    do {
      try await backend.deleteDatePlan(saved._id)
      dismiss()
    } catch { deleteFailed = true }
  }

  private func openInMaps(_ name: String, lat: Double, lng: Double) {
    let item = MKMapItem(placemark: MKPlacemark(coordinate: .init(latitude: lat, longitude: lng)))
    item.name = name
    item.openInMaps()
  }
}
