import MapKit
import ShelvrKit
import SwiftUI
import UserNotifications

struct SaveSpotRevealView: View {
  let id: String
  var done: (() -> Void)?
  let finish: (String?) -> Void
  var fix: (String?) -> Void = { _ in }
  var showMap: (MapFocus) -> Void = { _ in }
  let skip: (String) -> Void
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
  @Environment(\.accessibilitySwitchControlEnabled) private var switchControl
  @State private var save: LibrarySave?
  @State private var loaded = false
  @State private var offerReminders = false
  @AppStorage("swift.offeredSaveReminders") private var offeredReminders = false
  @State private var started = Date()
  @State private var ready: Date?
  @State private var reported = false
  @State private var staged: [StagedPin] = []
  @State private var undo: EditablePlace?
  @State private var written = 0
  @State private var pinCount = 0
  @State private var latched: [String]?
  @State private var names = SaveSpotReveal.PlaceList.loading
  @State private var placesAttempt = 0
  @State private var left = false
  @State private var editing = false
  @State private var busy = false
  @State private var shown = false
  @State private var failedExit: Exit?
  @State private var writes = Writes()
  @State private var selected: [String]?
  @State private var camera: MapCameraCommand?
  @State private var userMoved = false
  @State private var readFailed = false
  @Environment(\.palette) private var palette

  var body: some View {
    TimelineView(.periodic(from: started, by: Probe.still && latched != nil ? 3600 : 0.5)) { context in
      let _ = Probe.log("tick")
      switch reveal(at: context.date) {
      case .finding: ProgressView(copy("spots.finding"))
      case .map: Color.clear.task {
        let reason = readFailed && save == nil ? "read_failed"
          : SaveSpotReveal.skipReason(save: save, loaded: loaded, waited: context.date.timeIntervalSince(started))
        report("share_spots_skipped", ["reason": reason, "waited_ms": waited(context.date)])
        skip(reason)
      }
      case let .spots(cities, pins, unplaced):
        let spots = pins.filter { pin in !staged.contains { SpotRemoval.samePin(pin, $0) } }
          .map { Spot(pin: $0, place: MapPlace.saved(itemID: id, pin: $0), unplaced: false) }
          + unplaced.map { Spot(pin: $0, place: MapPlace.saved(itemID: id, pin: $0), unplaced: true) }
        var seen = Set<String>()
        let places = spots.compactMap(\.place).filter { seen.insert($0.id).inserted }
        VStack(spacing: 0) {
          MapCanvas(places: places, cameraCommand: camera, filters: MapFilters(), opening: nil, visited: [],
            selectedLabelID: spots.first { $0.id == selected }?.place?.id, copy: copy, topControlsHeight: 0, bottomControlsHeight: 0,
            locateFrame: nil, onArea: { _, _ in }, onUserMove: { userMoved = true }, onPick: { place in
              if spots.first(where: { $0.id == selected })?.place?.id != place.id { selected = spots.first { $0.place?.id == place.id }?.id }
            },
            onCluster: { cluster in selected = spots.first { $0.place?.id == cluster.first?.id }?.id }, onEmptyTap: { selected = nil })
            .ignoresSafeArea(edges: .top)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { _ in
              if !userMoved { camera = .init(action: .overview(places)) }
            }
            .onChange(of: places.map(\.id)) {
              if !userMoved { camera = .init(action: .overview(places)) }
            }
          let unmapped = SaveSpotReveal.unmapped(names.places)
          ViewThatFits(in: .vertical) {
            sheet(cities: cities, pins: pins, spots: spots, unmapped: unmapped)
            ScrollView { sheet(cities: cities, pins: pins, spots: spots, unmapped: unmapped) }
          }
          .padding(.top, -ShelvrStyle.Radius.story)
          .layoutPriority(1)
        }
          .navigationBarTitleDisplayMode(.inline)
          .toolbar {
            ToolbarItem(placement: .confirmationAction) {
              Button(copy("common.done")) { Task { await leaveAfterWrite(doneExit(spots, cities: cities)) } }.disabled(busy)
            }
          }
          .task {
            latched = cities
            pinCount = pins.count + unplaced.count
            report("share_spots_revealed", ["pin_count": pinCount, "city_count": cities.count, "unplaced_count": unplaced.count,
              "unmapped_count": SaveSpotReveal.unmapped(names.places).count, "waited_ms": waited(context.date)])
          }
          .task(id: pins.isEmpty ? nil : save?.id) {
            guard !offeredReminders, !pins.isEmpty, let save,
              !SampleReel.all.contains(where: { $0.url.absoluteString == save.url }) else { return }
            let settings = await UNUserNotificationCenter.current().notificationSettings()
            guard !Task.isCancelled, settings.authorizationStatus == .notDetermined else { return }
            offerReminders = true
          }
          .onChange(of: pins.count + unplaced.count) { _, count in pinCount = max(pinCount, count) }
      }
    }
    .onAppear { Probe.log("appear"); editing = false; shown = true }
    .onDisappear { Probe.log("disappear"); shown = false; if !editing { leave("back") } }
    .onChange(of: scenePhase) { _, phase in
      guard phase == .background, !staged.isEmpty else { return }
      let assertion = BackgroundAssertion()
      assertion.id = UIApplication.shared.beginBackgroundTask { assertion.end() }
      Task {
        _ = await persist().value
        assertion.end()
      }
    }
    .navigationBarBackButtonHidden(writesBeforeBack)
    .toolbar {
      if writesBeforeBack {
        ToolbarItem(placement: .topBarLeading) {
          Button {
            if busy { dismiss() } else { Task { await leaveAfterWrite(.back) } }
          } label: {
            Label(copy("common.back"), systemImage: "chevron.backward")
          }
        }
      }
    }
    .task {
      do {
        for try await entry in backend.librarySave(id: id) {
          guard !Task.isCancelled else { return }
          if ready == nil, entry?.status == "ready" { ready = .now }
          save = entry
          loaded = true
        }
      } catch { if !Task.isCancelled { readFailed = true; loaded = true; if save?.status != "ready" { save = nil } } }
    }
    .task(id: placesAttempt) {
      do { for try await value in backend.placesForSave(id) { names = .loaded(value?.places ?? []) } }
      catch { if !Task.isCancelled { names = .failed(names.places); Analytics.failure("share_spots_places_failed") } }
    }
  }

  private var writesBeforeBack: Bool { !staged.isEmpty && failedExit == nil }

  private func reveal(at now: Date) -> SaveSpotReveal {
    SaveSpotReveal.reveal(save: save, loaded: loaded, waited: now.timeIntervalSince(started),
      readyFor: ready.map { now.timeIntervalSince($0) } ?? 0, names: names, latched: latched)
  }

  private func sheet(cities: [String], pins: [EditablePlace], spots: [Spot], unmapped: [String]) -> some View {
    let action = primaryExit(for: spots.first { $0.id == selected } ?? spots.first, cities: cities)
    return VStack(alignment: .leading, spacing: ShelvrStyle.Space.row) {
      VStack(alignment: .leading, spacing: 2) {
        Text(copy("spots.addedTo", ["city": cities.formatted(.list(type: .and))])).font(.title3.bold()).accessibilityAddTraits(.isHeader)
        if spots.isEmpty && unmapped.isEmpty && !names.failed {
          Text(copy("spots.noneLeft")).font(.subheadline).foregroundStyle(palette.muted)
        } else {
          Text(copy("spots.count", count: spots.count + unmapped.count)).font(.subheadline).foregroundStyle(palette.muted)
        }
        if !unmapped.isEmpty {
          Text(copy("spots.unmapped", count: unmapped.count)).font(.subheadline).foregroundStyle(palette.muted)
        }
        if names.failed {
          HStack {
            Text(copy("spots.placesFailed")).font(.subheadline).foregroundStyle(palette.muted)
            Button(copy("common.retry")) { names = .loaded(names.places); placesAttempt += 1 }.font(.subheadline.bold())
          }
        }
      }
      .padding(.horizontal, ShelvrStyle.Space.screen)
      cards(pins: pins, spots: spots, unmapped: unmapped, showCity: cities.count > 1)
      if offerReminders && !spots.isEmpty {
        SaveReminderPreference(onShown: { offeredReminders = true })
          .padding(.horizontal, ShelvrStyle.Space.screen)
      }
      Group {
        switch action {
        case .done, .fix, .back:
          Button(copy("common.done")) { Task { await leaveAfterWrite(doneExit(spots, cities: cities)) } }
        case let .city(city):
          Button(copy("spots.openCity", ["city": city])) {
            Analytics.capture("share_spots_city_opened", ["pin_count": spots.count, "city_count": cities.count])
            Task { await leaveAfterWrite(action) }
          }
        case .map:
          Button(copy("spots.showOnMap")) {
            Analytics.capture("share_spots_map_opened", ["pin_count": spots.count, "city_count": cities.count])
            Task { await leaveAfterWrite(action) }
          }
        }
      }
      .buttonStyle(ShelvrPrimaryStyle(compact: true))
      .padding(.horizontal, ShelvrStyle.Space.screen)
      if let undo { undoBar(undo) }
      if let failedExit { retryBar(failedExit, current: action, done: doneExit(spots, cities: cities)) }
    }
    .disabled(busy)
    .padding(.vertical, ShelvrStyle.Space.inset)
    .fixedSize(horizontal: false, vertical: true)
    .background {
      UnevenRoundedRectangle(topLeadingRadius: ShelvrStyle.Radius.story, topTrailingRadius: ShelvrStyle.Radius.story, style: .continuous)
        .fill(palette.background)
        .shadow(color: palette.shadow.opacity(0.12), radius: 12, y: -2)
        .ignoresSafeArea(edges: .bottom)
    }
  }

  private func cards(pins: [EditablePlace], spots: [Spot], unmapped: [String], showCity: Bool) -> some View {
    ScrollViewReader { reader in
      ScrollView(.horizontal, showsIndicators: false) {
        HStack(spacing: ShelvrStyle.Space.related) {
          ForEach(spots) { spot in
            SpotCard(spot: spot, picked: spot.id == selected, showCity: showCity, removable: !spot.unplaced) {
              selected = spot.id
            } remove: {
              remove(spot.pin, among: pins)
            }
          }
          ForEach(unmapped, id: \.self) { name in
            UnmappedPlaceCard(name: name) { openFix(name, unmapped: unmapped.count) }
          }
          MissingPlaceCard { openFix(unmapped: unmapped.count) }
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, ShelvrStyle.Space.screen)
      }
      .onChange(of: selected) { _, id in
        guard let id else { return }
        withAnimation(.snappy) { reader.scrollTo(id, anchor: .center) }
      }
    }
  }

  private func undoBar(_ undo: EditablePlace) -> some View {
    HStack {
      Text(copy("cityMap.removedPlace", ["name": undo.name]))
      Spacer()
      Button(copy("common.undo")) { restore(undo) }.bold()
    }
    .padding().background(palette.surface, in: .rect(cornerRadius: ShelvrStyle.Radius.tile))
    .padding(.horizontal, ShelvrStyle.Space.screen)
    .task(id: UndoTimer(place: undo, assistive: voiceOver || switchControl)) {
      guard let expiry = UndoWindow.expiry(after: 6, voiceOver: voiceOver, switchControl: switchControl) else { return }
      do { try await Task.sleep(for: expiry) } catch { return }
      self.undo = nil
    }
  }

  private func primaryExit(for spot: Spot?, cities: [String]) -> Exit {
    guard let spot else { return .done(nil) }
    if spot.unplaced { return MapFocus(itemID: id, pin: spot.pin).map(Exit.map) ?? .done(nil) }
    return SaveSpotReveal.city(of: spot.pin, in: cities).map(Exit.city) ?? .done(nil)
  }

  private func doneExit(_ spots: [Spot], cities: [String]) -> Exit {
    .done(SaveSpotReveal.overview(itemID: id, kept: spots.filter { !$0.unplaced }.map(\.pin), cities: cities,
      around: spots.first { $0.id == selected }?.pin))
  }

  private func retryBar(_ failedExit: Exit, current: Exit, done: Exit) -> some View {
    HStack {
      Text(copy("errors.tryAgain"))
      Spacer()
      let retry: Exit = switch failedExit {
      case .city, .map: current
      case .done: done
      case .fix, .back: failedExit
      }
      Button(copy("common.retry")) { Task { await leaveAfterWrite(retry) } }.bold()
    }
    .padding().background(palette.surface, in: .rect(cornerRadius: ShelvrStyle.Radius.tile))
    .padding(.horizontal, ShelvrStyle.Space.screen)
  }

  private func openFix(_ name: String? = nil, unmapped: Int) {
    Probe.log("action fix")
    Analytics.capture("share_spots_fix_opened", ["pin_count": pinCount, "staged_removals": staged.count, "unmapped_count": unmapped])
    Task { await leaveAfterWrite(.fix(name)) }
  }

  private func remove(_ pin: EditablePlace, among pins: [EditablePlace]) {
    Analytics.capture("share_spots_place_removed", ["pin_count": pinCount])
    staged.append(SpotRemoval.stage(pin, among: pins))
    undo = pin
    if voiceOver {
      AccessibilityNotification.Announcement(UndoWindow.announcement(copy("cityMap.removedPlace", ["name": pin.name]), copy: copy)).post()
    }
    userMoved = false
  }

  private func restore(_ pin: EditablePlace) {
    Analytics.capture("share_spots_place_restored", ["pin_count": pinCount])
    if let index = staged.lastIndex(where: { $0.place == pin }) { staged.remove(at: index) }
    undo = nil
    userMoved = false
  }

  private func leaveAfterWrite(_ action: Exit) async {
    Probe.log("leave busy=\(busy) shown=\(shown)")
    guard !busy else { return }
    busy = true
    defer { busy = false }
    failedExit = nil
    guard await persist().value else {
      failedExit = action
      return
    }
    Probe.log("persisted shown=\(shown)")
    guard shown else { return }
    switch action {
    case let .done(overview):
      log("done")
      if let done { done() } else if let overview { showMap(overview) } else { finish(nil) }
    case let .city(city):
      log("city")
      finish(city)
    case let .map(focus):
      log("map")
      showMap(focus)
    case let .fix(name):
      log("fix")
      editing = true
      fix(name)
    case .back:
      dismiss()
    }
  }

  private func leave(_ via: String) {
    log(via)
    _ = persist()
  }

  private func log(_ via: String) {
    guard !left, pinCount > 0 else { return }
    left = true
    Analytics.capture("share_spots_left", ["pin_count": pinCount, "removed": written + staged.count, "via": via])
  }

  private func persist() -> Task<Bool, Never> {
    let previous = writes.last
    let task = Task { @MainActor in
      _ = await previous?.value
      undo = nil
      let pending = staged
      guard !pending.isEmpty else { return true }
      let saved = await SpotRemoval.write(pending, list: { try await backend.readyPlaces(id, within: 8) }) {
        try await backend.savePlaces($0, version: $1, id: id)
      }
      if saved {
        written += pending.count
        staged.removeAll { pending.contains($0) }
      } else {
        Analytics.failure("spots_removal_failed")
      }
      return saved
    }
    writes.last = task
    return task
  }

  private func waited(_ now: Date) -> Int { Int(now.timeIntervalSince(started) * 1000) }

  private func report(_ event: String, _ properties: [String: Any]) {
    guard !reported else { return }
    reported = true
    Analytics.capture(event, properties)
  }
}

private struct Spot: Identifiable {
  let pin: EditablePlace
  let place: MapPlace?
  let unplaced: Bool
  var id: [String] { SaveSpotReveal.cardID(pin) }
}

private struct SpotCard: View {
  let spot: Spot
  let picked: Bool
  let showCity: Bool
  let removable: Bool
  let pick: () -> Void
  let remove: () -> Void
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    let wide = typeSize.isAccessibilitySize
    HStack(alignment: wide ? .top : .center, spacing: 0) {
      Button(action: pick) {
        let layout = wide
          ? AnyLayout(VStackLayout(alignment: .leading, spacing: ShelvrStyle.Space.related))
          : AnyLayout(HStackLayout(spacing: ShelvrStyle.Space.related))
        layout {
          artwork
          VStack(alignment: .leading, spacing: 2) {
            Text(spot.pin.name).font(.subheadline.weight(.semibold)).lineLimit(wide ? 3 : 1)
            if let detail = spot.unplaced ? Optional(copy("spots.cityNotSet"))
              : showCity ? spot.pin.city ?? copy.placeCategory(spot.pin.category) : copy.placeCategory(spot.pin.category) ?? spot.pin.city {
              Text(detail).font(.caption).foregroundStyle(palette.muted).lineLimit(1)
            }
          }
          .frame(maxWidth: wide ? 220 : 130, alignment: .leading)
          .fixedSize(horizontal: false, vertical: true)
        }
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityAddTraits(picked ? .isSelected : [])
      if removable {
        Button(action: remove) {
          Image(systemName: "minus").font(.footnote.weight(.bold)).foregroundStyle(palette.muted)
            .frame(width: 28, height: 28).background(palette.well, in: Circle())
            .frame(width: ShelvrStyle.hitTarget, height: ShelvrStyle.hitTarget, alignment: .trailing)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(copy("spots.removePlace", ["name": spot.pin.name]))
      }
    }
    .padding(.leading, ShelvrStyle.Space.related)
    .padding(.trailing, removable ? ShelvrStyle.Space.tight : ShelvrStyle.Space.related)
    .padding(.vertical, ShelvrStyle.Space.related)
    .frame(maxHeight: .infinity)
    .background(palette.surface, in: .rect(cornerRadius: ShelvrStyle.Radius.card, style: .continuous))
    .overlay {
      RoundedRectangle(cornerRadius: ShelvrStyle.Radius.card, style: .continuous)
        .strokeBorder(picked ? palette.ink : .clear, lineWidth: 2)
    }
  }

  private var artwork: some View {
    Color(uiColor: MapPinPalette.color(for: nil)).opacity(0.12)
      .overlay {
        if let place = spot.place {
          PlacePhoto(source: .lookAround(place)) { Text(place.emoji ?? "📍").font(.title3) }
        } else {
          Text("📍").font(.title3)
        }
      }
      .frame(width: 48, height: 48)
      .clipShape(.rect(cornerRadius: ShelvrStyle.Radius.tile, style: .continuous))
      .accessibilityHidden(true)
  }
}

private struct UnmappedPlaceCard: View {
  let name: String
  let action: () -> Void
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    let wide = typeSize.isAccessibilitySize
    Button(action: action) {
      let layout = wide
        ? AnyLayout(VStackLayout(alignment: .leading, spacing: ShelvrStyle.Space.related))
        : AnyLayout(HStackLayout(spacing: ShelvrStyle.Space.related))
      layout {
        Image(systemName: "mappin.slash").font(.title3).foregroundStyle(palette.muted)
          .frame(width: 48, height: 48).background(palette.well, in: .rect(cornerRadius: ShelvrStyle.Radius.tile, style: .continuous))
          .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 2) {
          Text(name).font(.subheadline.weight(.semibold)).lineLimit(wide ? 3 : 1)
          Text(copy("spots.notOnMap")).font(.caption).foregroundStyle(palette.muted).lineLimit(1)
          Text(copy("spots.findOnMap")).font(.caption.weight(.semibold)).foregroundStyle(palette.primaryText)
        }
        .frame(width: wide ? 220 : 130, alignment: .leading)
        .fixedSize(horizontal: false, vertical: true)
      }
      .padding(ShelvrStyle.Space.related)
      .frame(maxHeight: .infinity)
      .background(palette.surface, in: .rect(cornerRadius: ShelvrStyle.Radius.card, style: .continuous))
      .contentShape(.rect(cornerRadius: ShelvrStyle.Radius.card, style: .continuous))
    }
    .buttonStyle(.plain)
  }
}

private struct MissingPlaceCard: View {
  let action: () -> Void
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    let card = RoundedRectangle(cornerRadius: ShelvrStyle.Radius.card, style: .continuous)
    Button(action: action) {
      HStack(spacing: ShelvrStyle.Space.related) {
        Image(systemName: "plus").font(.subheadline.weight(.semibold))
          .frame(width: 32, height: 32).background(palette.well, in: Circle())
          .accessibilityHidden(true)
        Text(copy("spots.addMissing")).font(.subheadline.weight(.semibold))
          .fixedSize(horizontal: !typeSize.isAccessibilitySize, vertical: false)
      }
      .foregroundStyle(palette.primaryText)
      .padding(.horizontal, ShelvrStyle.Space.row)
      .frame(width: typeSize.isAccessibilitySize ? 240 : nil)
      .frame(maxHeight: .infinity)
      .overlay { card.strokeBorder(palette.border, style: StrokeStyle(lineWidth: 1.5, dash: [6, 4])) }
      .contentShape(card)
    }
    .buttonStyle(.plain)
  }
}

private enum Exit {
  case done(MapFocus?), city(String), map(MapFocus), fix(String?), back
}

@MainActor private final class Writes {
  var last: Task<Bool, Never>?
}

@MainActor private final class BackgroundAssertion {
  var id = UIBackgroundTaskIdentifier.invalid

  func end() {
    guard id != .invalid else { return }
    UIApplication.shared.endBackgroundTask(id)
    id = .invalid
  }
}

private struct UndoTimer: Equatable {
  let place: EditablePlace
  let assistive: Bool
}
