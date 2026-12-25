import MapKit
import PhotosUI
import ShelvrKit
import SwiftUI

struct CityTripView: View {
  let id: String
  var sharedOnly = false
  var open: (String) -> Void = { _ in }
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.dismiss) private var dismiss
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
  @Environment(\.accessibilitySwitchControlEnabled) private var switchControl
  @State private var confirmingDeletion = false
  @State private var confirmingInvite = false
  @State private var trip: CityTrip?
  @State private var editing: CityTrip.Stop?
  @State private var editFailed = false
  @State private var startFailed = false
  @State private var lastDayFull = false
  @State private var savingStarts: [Int: Int] = [:]
  @State private var savedStarts: [Int: Int] = [:]
  @State private var busy = false
  @State private var undo: (String, TripPosition, String, TripUndoPlacement)?
  @State private var opened = false
  @State private var undoGeneration = 0
  @State private var hidden = false
  @State private var undoUnannounced = false
  @State private var renaming = false
  @State private var changingStart: TripStartChange?
  @State private var newName = ""
  @State private var loaded = false
  @State private var failed = false
  @State private var attempt = 0
  @State private var shareToken: String?
  @State private var shareLoaded = false
  @State private var shareGate = SocialOperation(placement: "trip_share")
  @State private var editGate = SocialOperation(placement: "trip_edit")
  @State private var sharing: SharedTripLink?
  @State private var shareFailed = false
  @State private var shareAttempt = 0
  @State private var confirmingRevoke = false
  @State private var pickingCover = false
  @State private var coverItem: PhotosPickerItem?
  @State private var focus = TripFocus.all
  @State private var detent = TripSheetDetent.half
  @State private var camera = MapCameraPosition.automatic
  @State private var cityRegion: MapCameraPosition?
  @State private var selected: String?
  @State private var scrollTarget: String?
  @State private var onScreen = false
  @State private var framedKey: TripFrameKey?
  @State private var appearances = 0
  @State private var placeSheet: MapPlace?
  @State private var startSave: Task<Void, Never>?
  @State private var editingStay = false
  @Environment(\.palette) private var palette
  @Environment(\.locale) private var locale

  var body: some View {
    Group {
      if failed { Button(copy("common.retry")) { attempt += 1 } }
      else if loaded && sharedOnly && trip?.listId == nil { TripRevocationView(id: id) }
      else if let trip {
        GeometryReader { geo in
          let heights = TripSheetHeights(total: geo.size.height)
          ZStack(alignment: .bottom) {
            TripDayMap(trip: trip, focus: trip.valid(focus), selected: selected, position: $camera) { pin in
              if trip.valid(focus) == .all {
                let target: TripFocus = pin.day == 0 ? .unplanned : .day(pin.day)
                choose(target, in: trip)
                selected = pin.id
                Task {
                  try? await Task.sleep(for: .milliseconds(250))
                  if selected == pin.id, focus == target { scrollTarget = pin.id }
                }
                return
              }
              selected = pin.id
              scrollTarget = pin.id
              withAnimation(.snappy) { camera = TripCamera.stop(pin.stop) }
            }
            .safeAreaPadding(.bottom, heights[min(detent, .half)])
            .accessibilityHidden(detent == .full)
            .onChange(of: trip.frameKey(for: focus)) { if onScreen { frame(trip) } }
            .onAppear { onScreen = true; appearances += 1 }
            .onDisappear { onScreen = false }
            .task(id: appearances) {
              guard appearances > 1 else { return }
              try? await Task.sleep(for: .milliseconds(450))
              if !Task.isCancelled, onScreen, let trip = self.trip, trip.frameKey(for: focus) != framedKey { frame(trip) }
            }
            .ignoresSafeArea(edges: .bottom)
            TripSheet(detent: $detent, heights: heights) { dayChips(trip) } content: { sheetList(trip) }
          }
        }
        .toolbarBackground(.visible, for: .navigationBar)
        .navigationBarTitleDisplayMode(.inline)
         .task(id: shareAttempt) {
          shareFailed = false
          do {
            for try await token in backend.socialQuery("tripShares:getShareToken", arguments: ["tripId": id], as: String?.self) {
              shareToken = token
              shareLoaded = true
            }
          } catch { if !Task.isCancelled { shareFailed = true } }
        }
         .toolbar {
          Menu {
            Button(copy("tripPlanner.nameLabel")) { newName = trip.name ?? ""; renaming = true }.disabled(writing)
            Button(copy(trip.startDay == nil ? "tripSetup.startDate" : "tripPlanner.changeStartDate")) {
              changingStart = TripStartChange(original: trip.startDay)
            }
            if trip.days.count < TripSetup.maxDays {
              Button(copy("tripPlanner.addDay")) { setDays(trip.days.count + 1, from: trip.days.count) }.disabled(changingDays)
            }
            if trip.days.count > 1 {
              Button(copy("tripPlanner.removeLastDay")) {
                if trip.days.last?.isEmpty == true { setDays(trip.days.count - 1, from: trip.days.count) }
                else {
                  lastDayFull = true
                  AccessibilityNotification.Announcement(copy("tripPlanner.lastDayFull", ["day": dayTitle(trip.days.count)])).post()
                }
              }
              .disabled(changingDays)
            }
            if !sharedOnly, trip.stay == nil {
              Button(copy("tripSetup.addStay")) { editingStay = true }
            }
            if !sharedOnly {
              Button(copy(trip.cover == nil ? "tripSetup.cover" : "tripSetup.changeCover")) { pickingCover = true }.disabled(writing)
              if trip.cover != nil {
                Button(copy("tripSetup.removeCover"), role: .destructive) { change(clearPrevious: false) { try await backend.setTripCover(id, cover: nil) } }.disabled(writing)
              }
            }
            if shareToken != nil {
              Button(copy("tripShare.revoke"), role: .destructive) { confirmingRevoke = true }.disabled(writing)
            }
            Button(copy("tripPlanner.delete"), role: .destructive) { confirmingDeletion = true }.disabled(writing)
          } label: { Label(copy("tripPlanner.tripActions"), systemImage: "ellipsis.circle") }
        }
        .photosPicker(isPresented: $pickingCover, selection: $coverItem, matching: .images)
        .onChange(of: coverItem) { _, item in
          guard let item else { return }
          coverItem = nil
          change(clearPrevious: false) {
            guard let data = try await item.loadTransferable(type: Data.self), let jpeg = TripCoverImage.jpeg(data) else { throw CocoaError(.fileReadCorruptFile) }
            try await backend.setTripCover(id, cover: jpeg.base64EncodedString())
          }
        }
        .alert(copy("tripShare.revoke"), isPresented: $confirmingRevoke) {
          Button(copy("common.cancel"), role: .cancel) {}
          Button(copy("tripShare.revoke"), role: .destructive) {
            guard let token = shareToken else { return }
            change(clearPrevious: false) { try await backend.client.mutation("tripShares:revokeShare", with: ["tripId": id, "token": token]) }
          }
        } message: { Text(copy("tripShare.revokeBody")) }
        .confirmationDialog(copy("tripPlanner.deleteTitle"), isPresented: $confirmingDeletion, titleVisibility: .visible) {
          Button(copy("tripPlanner.delete"), role: .destructive) { change {
            try await backend.client.mutation("tripPlannerData:deleteTripPlan", with: ["tripId": id])
            Analytics.capture("trip_plan_deleted")
            dismiss()
          } }
          Button(copy("common.cancel"), role: .cancel) {}
        } message: { Text(copy("tripPlanner.deleteBody")) }
        .alert(copy("tripPlanner.nameLabel"), isPresented: $renaming) {
          TextField(copy("tripPlanner.nameLabel"), text: $newName)
          Button(copy("common.save")) {
            let changed = TripEdit.renamed(newName, from: trip.name)
            change {
              try await backend.renameTrip(id, name: newName)
              if changed { Analytics.capture("trip_plan_renamed", ["cleared": newName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty]) }
            }
          }
            .disabled(newName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || newName.utf16.count > 80)
          Button(copy("common.cancel"), role: .cancel) {}
        }
        .sheet(item: $editing) { stop in TripStopEditor(stop: stop) { undo = nil }.paletteSheet() }
        .sheet(isPresented: $editingStay) {
          TripStayEditSheet(tripID: id, city: trip.city, current: trip.stay).paletteSheet()
        }
        .sheet(item: $changingStart) { change in
          TripStartSheet(tripID: id, from: change.original, current: self.trip?.startDay).paletteSheet()
        }
        .sheet(item: $placeSheet) { place in
          MapPlaceSheet(place: place, todayHours: nil) { route in
            placeSheet = nil
            open(route)
          }
          .presentationDetents([.medium, .large])
          .environment(\.palette, palette.raised)
        }
        .sheet(item: $sharing) { link in ActivitySheet(items: [link.url]) }
        .socialOperation(shareGate, failure: copy("errors.tryAgain"), close: copy("common.close"))
        .socialOperation(editGate, failure: copy("tripPlanner.editFailed"), close: copy("common.close"))
        .navigationTitle(trip.name ?? copy("tripPlanner.tripTitle", ["city": trip.city]))
      } else if loaded { ContentUnavailableView(copy("tripPlanner.goneTitle"), systemImage: "suitcase") }
      else if backend.isOffline { Text(copy("errors.connection")) }
      else { ProgressView() }
    }
    .onAppear { hidden = false }
    .onDisappear { hidden = true; undo = nil }
    .onChange(of: undoShown) { _, shown in
      guard shown, undoUnannounced else { return }
      undoUnannounced = false
      if voiceOver { AccessibilityNotification.Announcement(copy("common.undo")).post() }
    }
    .task(id: "\(undoGeneration):\(voiceOver || switchControl):\(undoShown)") {
      guard undoShown, let expiry = UndoWindow.expiry(after: 10, voiceOver: voiceOver, switchControl: switchControl) else { return }
      try? await Task.sleep(for: expiry)
      if !Task.isCancelled { undo = nil }
    }
    .task(id: "\(attempt):\(sharedOnly)") {
      failed = false
      loaded = false
      trip = nil
      do {
        for try await trip in backend.cityTrip(id, sharedOnly: sharedOnly) {
          try Task.checkCancellation()
          if let stop = undo?.0, undo?.3.keeps(trip?.day(of: stop)) == false { undo = nil }
          self.trip = trip
          loaded = true
          if let trip, case .day(let day) = focus, day > trip.days.count, !trip.days.isEmpty { focus = .day(trip.days.count) }
          if let trip, !opened {
            opened = true
            framedKey = trip.frameKey(for: focus)
            camera = position(trip, focus)
            if trip.framed(for: .all).isEmpty { centerOnCity(trip.city) }
            let stops = trip.days.flatMap { $0 }
            Analytics.capture("trip_plan_opened", ["days": trip.days.count, "stops": stops.count,
              "saved": stops.filter { $0.source == "save" }.count])
          }
        }
      } catch { if !Task.isCancelled { failed = true } }
    }
  }

  private func dayChips(_ trip: CityTrip) -> some View {
    let shown = trip.valid(focus)
    let inviteButton = sharedOnly || !(shareLoaded || shareFailed) ? nil :
      TripInviteButton(action: invite, inviting: shareGate.busy, confirming: $confirmingInvite) {
        Analytics.capture("trip_invite_confirmed")
        sendInvite()
      }
    return VStack(alignment: .leading, spacing: 8) {
      TripSummaryHeader(trip: trip, editStay: sharedOnly ? nil : { editingStay = true }) {
        if let listId = trip.listId {
          TripPeopleSlot(listId: listId, canInvite: !sharedOnly) { inviteButton }
        } else {
          inviteButton
        }
      }
      ScrollView(.horizontal, showsIndicators: false) {
        HStack(spacing: 8) {
          chip(copy("tripPlanner.overview"), color: nil, on: shown == .all) { choose(.all, in: trip) }
          ForEach(1..<(trip.days.count + 1), id: \.self) { day in
            chip(dayTitle(day), color: palette.tripDay(day), on: shown == .day(day)) { choose(.day(day), in: trip) }
          }
          if !trip.unplanned.isEmpty {
            chip(copy("tripPlanner.unplannedCount", ["count": trip.unplanned.count.formatted()]), color: palette.tripDay(0), on: shown == .unplanned) { choose(.unplanned, in: trip) }
          }
        }
        .padding(.horizontal, 20)
      }
      undoButton
    }
    .padding(.bottom, 8)
  }

  private func chip(_ title: String, color: Color?, on: Bool, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      HStack(spacing: 6) {
        if let color, !on { Circle().fill(color).frame(width: 8, height: 8).accessibilityHidden(true) }
        Text(title).font(.subheadline.weight(.semibold)).lineLimit(1)
      }
      .padding(.horizontal, 14).frame(minHeight: 36)
      .foregroundStyle(on ? (color == nil ? palette.onInk : palette.onTripDay) : palette.foreground)
      .background(on ? color ?? palette.ink : palette.frame, in: Capsule())
      .overlay { Capsule().strokeBorder(on ? .clear : palette.border) }
      .contentShape(Capsule())
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(on ? .isSelected : [])
  }

  private func sheetList(_ trip: CityTrip) -> some View {
    let shown = trip.valid(focus)
    return ScrollViewReader { proxy in
      ScrollView {
        VStack(alignment: .leading, spacing: 0) {
          Color.clear.frame(height: 0).id(Self.listTop)
          notices
          if let day = shown.day {
            stops(trip, day: day, timed: true)
          } else {
            VStack(spacing: 10) {
              ForEach(1..<(trip.days.count + 1), id: \.self) { day in
                TripDayCard(trip: trip, day: day) { choose(.day(day), in: trip) }
              }
              if !trip.unplanned.isEmpty {
                TripDayCard(trip: trip, day: 0) { choose(.unplanned, in: trip) }
              }
            }
            .padding(.horizontal, 20).padding(.top, 8)
            if trip.unplanned.isEmpty { add(day: 0, empty: false) }
          }
        }
        .padding(.bottom, 24)
      }
      .scrollBounceBehavior(.basedOnSize)
      .disabled(writing)
      .onChange(of: scrollTarget) { _, target in
        guard let target else { return }
        withAnimation(.snappy) { proxy.scrollTo(target, anchor: .top) }
        scrollTarget = nil
      }
      .onChange(of: focus) { proxy.scrollTo(Self.listTop, anchor: .top) }
    }
  }

  private static let listTop = "trip-list-top"

  private var writing: Bool { busy || editGate.busy }

  private var changingDays: Bool { writing || savingStarts.values.contains { $0 > 0 } }

  private func position(_ trip: CityTrip, _ focus: TripFocus) -> MapCameraPosition {
    let points = trip.framed(for: trip.valid(focus))
    return points.isEmpty ? cityRegion ?? .automatic : TripCamera.framing(points)
  }

  private func centerOnCity(_ city: String) {
    Task {
      guard let found = await backend.tripCityCenter(city, locale: copy.locale), trip?.city == city else { return }
      cityRegion = .region(MKCoordinateRegion(center: found.center, latitudinalMeters: 20_000, longitudinalMeters: 20_000))
      if let trip, trip.framed(for: trip.valid(focus)).isEmpty, !camera.positionedByUser { camera = position(trip, focus) }
    }
  }

  @ViewBuilder private var undoButton: some View {
    if let undo, undoShown {
      Button { change(clearPrevious: false) {
        _ = try await backend.moveTripStop(undo.0, day: undo.1.day, index: undo.1.index)
        Analytics.capture("trip_plan_edit_undone", ["action": undo.2])
        self.undo = nil
      } } label: {
        Label(copy("common.undo"), systemImage: "arrow.uturn.backward")
          .font(.subheadline.weight(.semibold)).frame(minHeight: ShelvrStyle.hitTarget)
      }
      .foregroundStyle(palette.primaryText)
      .disabled(writing)
      .padding(.horizontal, 20)
    }
  }

  @ViewBuilder private var notices: some View {
    if lastDayFull, let trip, trip.days.last?.isEmpty == false {
      Text(copy("tripPlanner.lastDayFull", ["day": dayTitle(trip.days.count)])).font(.footnote).foregroundStyle(palette.muted)
        .padding(.horizontal, 20).padding(.vertical, 8)
    }
    if editFailed || startFailed {
      Text(copy("tripPlanner.editFailed")).font(.footnote).foregroundStyle(palette.muted)
        .padding(.horizontal, 20).padding(.vertical, 8)
    }
  }

  @ViewBuilder private func stops(_ trip: CityTrip, day: Int, timed: Bool = false) -> some View {
    let stops = trip.stops(on: day)
    let timeline = timed && day > 0 && !stops.isEmpty ? trip.timeline(for: day) : nil
    if let timeline {
      TripDayHeader(day: timeline, count: stops.count, saving: savingStarts[day, default: 0] > 0, saved: savedStarts[day]) { start in setStart(start, day: day) }.id(day)
    }
    ForEach(Array(stops.enumerated()), id: \.element.id) { position, stop in
      let timing = timeline?.stops.indices.contains(position) == true ? timeline?.stops[position] : nil
      let waits = timing.map { $0.wait >= TripTimeline.shownWait } ?? false
      if let timing, waits {
        TripFreeTime(until: timing.start, leg: timing.leg, day: day)
      } else if let leg = timing?.leg {
        TripTravelGap(leg: leg, day: day) { EmptyView() }
      }
      editableRow(stop, trip: trip, day: day, index: position, timing: timing).id(stop.id)
    }
    add(day: day, empty: stops.isEmpty && day != 0)
  }

  private func setStart(_ start: Int, day: Int) {
    let previous = startSave
    savingStarts[day, default: 0] += 1
    startSave = Task {
      await previous?.value
      startFailed = false
      do {
        try await backend.setTripDayStart(id, day: day, time: TripTimeline.text(start))
        savedStarts[day] = start
        Analytics.capture("trip_plan_day_start_set", ["reset": false])
      } catch {
        savedStarts[day] = nil
        if SaveFailure(error) == .proRequired { editGate.askToPurchase { setStart(start, day: day) } }
        else { startFailed = true }
      }
      savingStarts[day, default: 1] -= 1
    }
  }

  private func setLength(_ minutes: Int?, of stop: CityTrip.Stop) {
    change {
      try await backend.setStopMinutes(stop.id, minutes: minutes)
      Analytics.capture("trip_plan_stop_length_set", ["minutes": minutes ?? TripTimeline.suggestedMinutes(for: stop), "reset": minutes == nil])
    }
  }

  private func openPlace(_ stop: CityTrip.Stop, in trip: CityTrip) {
    Analytics.capture("trip_plan_stop_opened", ["source": stop.source ?? "added", "action": "card"])
    placeSheet = stop.mapPlace(in: trip.city)
  }

  private func invite() {
    Analytics.capture("trip_invite_tapped", ["had_link": shareToken != nil])
    if shareFailed { shareAttempt += 1 }
    if TripEdit.confirmsInvite(existing: shareToken) { confirmingInvite = true } else { sendInvite() }
  }

  private func sendInvite() {
    let existing = shareToken
    shareGate.run { sharing = SharedTripLink(url: try await backend.tripInviteURL(id, existing: existing)) }
  }

  private func dayTitle(_ day: Int) -> String {
    day == 0 ? copy("tripPlanner.unplanned") : copy("trip.dayTab", ["day": day.formatted()])
  }

  private func choose(_ next: TripFocus, in trip: CityTrip) {
    focus = next
    if let selected, !trip.pins(for: next).contains(where: { $0.id == selected }) { self.selected = nil }
    if detent == .full { detent = .half }
    framedKey = trip.frameKey(for: next)
    withAnimation(.snappy) { camera = position(trip, next) }
  }

  private func frame(_ trip: CityTrip) {
    framedKey = trip.frameKey(for: focus)
    withAnimation(.snappy) { camera = position(trip, focus) }
  }

  private func add(day: Int, empty: Bool) -> some View {
    Group {
      if let link = AppLink("/add-trip-stop?tripId=\(id)&day=\(day)") {
        NavigationLink(value: link) {
          if empty {
            TripEmptyDayAdd(title: copy("tripSetup.emptyDay"), action: copy("tripPlanner.addPlace"))
          } else {
            Label(copy("tripPlanner.addPlace"), systemImage: "plus")
              .font(.subheadline.weight(.semibold)).foregroundStyle(palette.primaryText)
              .padding(.horizontal, 20).padding(.vertical, 10)
              .frame(maxWidth: .infinity, alignment: .leading)
              .contentShape(Rectangle())
          }
        }
        .buttonStyle(.plain)
      }
    }
  }

  private func editableRow(_ stop: CityTrip.Stop, trip: CityTrip, day: Int, index: Int, timing: TripTimelineStop? = nil) -> some View {
    let count = trip.stops(on: day).count
    let chosen = selected == stop.id
    return HStack(alignment: .top, spacing: 4) {
      VStack(alignment: .leading, spacing: 8) {
        Button {
          selected = stop.id
          if detent == .full { detent = .half }
          withAnimation(.snappy) { camera = TripCamera.stop(stop) }
          openPlace(stop, in: trip)
        } label: { row(stop, city: trip.city, number: index + 1, day: day, chosen: chosen, timing: timing) }
        .buttonStyle(.plain)
        .accessibilityAddTraits(chosen ? .isSelected : [])
        if let timing {
          TripStopChips(stop: stop, timing: timing, city: trip.city) { minutes in setLength(minutes, of: stop) }
        }
      }
      Menu {
        Button(copy("plan.openMaps")) { openInMaps(stop) }
        Button(copy("tripPlanner.stopDetails")) { editing = stop }
        if index > 0 { Button(copy("tripPlanner.moveUp")) { move(stop, from: day, day: day, index: index - 1) } }
        if index + 1 < count { Button(copy("tripPlanner.moveDown")) { move(stop, from: day, day: day, index: index + 1) } }
        ForEach(0...trip.days.count, id: \.self) { target in
          if target != day {
            Button(target == 0 ? copy("tripPlanner.moveToUnplanned") :
              copy("tripPlanner.moveToDay", ["day": dayTitle(target)])) {
              move(stop, from: day, day: target, index: trip.stops(on: target).count)
            }
          }
        }
        if day != 0 {
          Button(copy("tripPlanner.removeStop", ["name": stop.name]), role: .destructive) {
            change {
              let removed = copy("tripPlanner.removed", ["name": stop.name])
              offerUndo(stop.id, try await backend.removeTripStop(stop.id), to: 0, shown: day, kind: "remove",
                message: removed, settled: removed)
              Analytics.capture("trip_plan_stop_removed", ["source": stop.source ?? "added"])
            }
          }
        }
      } label: {
        Image(systemName: "ellipsis").font(.body.weight(.semibold)).foregroundStyle(palette.muted)
          .frame(width: ShelvrStyle.hitTarget, height: ShelvrStyle.hitTarget).contentShape(Rectangle())
      }
      .accessibilityLabel(copy("tripPlanner.stopActions", ["name": stop.name]))
      .padding(.top, -8).padding(.trailing, -8)
    }
    .padding(TripCard.inset)
    .background(palette.frame, in: RoundedRectangle(cornerRadius: ShelvrStyle.Radius.card, style: .continuous))
    .overlay {
      RoundedRectangle(cornerRadius: ShelvrStyle.Radius.card, style: .continuous)
        .strokeBorder(chosen ? palette.tripDay(day) : palette.border, lineWidth: chosen ? 2 : 1)
    }
    .padding(.horizontal, TripCard.margin).padding(.vertical, 4)
  }

  private func openInMaps(_ stop: CityTrip.Stop) {
    Analytics.capture("trip_plan_stop_opened", ["source": stop.source ?? "added", "action": "maps"])
    let item = MKMapItem(placemark: .init(coordinate: .init(latitude: stop.lat, longitude: stop.lng)))
    item.name = stop.name
    item.openInMaps()
  }

  private var undoShown: Bool { undo.map { $0.3.shows(trip?.day(of: $0.0)) } ?? false }

  private func offerUndo(_ id: String, _ position: TripPosition, to day: Int, shown: Int, kind: String, message: String, settled: String) {
    undoGeneration += 1
    undoUnannounced = false
    var placement = TripUndoPlacement(day: day, from: position.day, shown: shown)
    guard !hidden, placement.offered(trip?.day(of: id)) else {
      undo = nil
      if voiceOver { AccessibilityNotification.Announcement(settled).post() }
      return
    }
    undo = (id, position, kind, placement)
    let visible = placement.shows(trip?.day(of: id))
    undoUnannounced = !visible
    if voiceOver { AccessibilityNotification.Announcement(visible ? UndoWindow.announcement(message, copy: copy) : message).post() }
  }

  private func move(_ stop: CityTrip.Stop, from: Int, day: Int, index: Int) {
    let message = from == day ? copy("tripPlanner.moved", ["name": stop.name])
      : copy("tripPlanner.movedTo", ["name": stop.name, "day": dayTitle(day)])
    change {
      offerUndo(stop.id, try await backend.moveTripStop(stop.id, day: day, index: index), to: day, shown: from, kind: "move", message: message,
        settled: copy("tripPlanner.moved", ["name": stop.name]))
      Analytics.capture("trip_plan_stop_moved", ["across_days": from != day, "method": "menu"])
    }
  }

  private func setDays(_ to: Int, from: Int) {
    lastDayFull = false
    change {
      try await backend.setTripDays(id, from: from, to: to)
      Analytics.capture("trip_plan_days_changed", ["days": to])
    }
  }

  private func change(clearPrevious: Bool = true, _ operation: @escaping @MainActor () async throws -> Void) {
    guard !writing else { return }
    busy = true
    editFailed = false
    if clearPrevious { undo = nil }
    Task {
      defer { busy = false }
      do { try await operation() } catch {
        if SaveFailure(error) == .proRequired { return editGate.askToPurchase(then: operation) }
        editFailed = true
        scrollTarget = Self.listTop
        AccessibilityNotification.Announcement(copy("tripPlanner.editFailed")).post()
      }
    }
  }

  private func row(_ stop: CityTrip.Stop, city: String, number: Int, day: Int, chosen: Bool, timing: TripTimelineStop? = nil) -> some View {
    let timed = timing.map { !$0.missed } ?? false
    let meta = (timed ? [stop.area] : [stop.time, stop.area]).compactMap { $0 }.joined(separator: " · ")
    return HStack(alignment: .top, spacing: 12) {
      let place = stop.mapPlace(in: city)
      PlacePhoto(source: .venue(place, size: TripCard.photo)) {
        if let emoji = place.emoji {
          palette.tripDay(day).opacity(0.22).overlay { Text(emoji).font(.title) }
        } else {
          HomeMapBadge(palette: palette, side: TripCard.photo)
        }
      }
      .frame(width: TripCard.photo, height: TripCard.photo)
      .clipShape(RoundedRectangle(cornerRadius: ShelvrStyle.Radius.tile, style: .continuous))
      .overlay(alignment: .topLeading) {
        Text(number.formatted())
          .font(.system(size: 12, weight: .bold, design: .rounded))
          .foregroundStyle(palette.onTripDay)
          .frame(width: 22, height: 22)
          .background(palette.tripDay(day), in: Circle())
          .overlay { Circle().strokeBorder(palette.frame, lineWidth: 2) }
          .offset(x: -6, y: -6)
      }
      .accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 2) {
        Text(stop.name).font(.subheadline.bold())
        if let timing { stopTime(timing) }
        HStack(spacing: 6) {
          if !meta.isEmpty { Text(meta).font(.caption.weight(.semibold)).foregroundStyle(palette.muted) }
          TripSourceTag(source: stop.source)
        }
        if let why = stop.why {
          Text(why).font(.footnote).foregroundStyle(palette.muted).lineLimit(chosen ? nil : 2)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .foregroundStyle(palette.foreground)
    .contentShape(Rectangle())
  }

  private func stopTime(_ timing: TripTimelineStop) -> some View {
    let warn = timing.late || timing.missed
    return HStack(spacing: 4) {
      Image(systemName: warn ? "exclamationmark.triangle.fill" : "clock")
        .accessibilityLabel(warn ? copy(timing.late ? "tripTimeline.late" : "tripTimeline.missed") : "")
        .accessibilityHidden(!warn)
      Text(timing.timeRange(locale: locale)).monospacedDigit()
    }
    .font(.caption.weight(.semibold))
    .foregroundStyle(warn ? palette.primaryText : palette.foreground)
  }
}

private struct TripStartChange: Identifiable {
  let original: PlanDay?
  let id = UUID()
}

private struct TripStartSheet: View {
  let tripID: String
  let current: PlanDay?
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.locale) private var locale
  @Environment(\.dismiss) private var dismiss
  @State private var from: PlanDay?
  @State private var day: Date
  @State private var busy = false
  @State private var failed = false
  @State private var movedElsewhere = false
  @State private var latest: PlanDay?
  @State private var picked = false
  @State private var gate = SocialOperation(placement: "trip_edit")

  init(tripID: String, from: PlanDay?, current: PlanDay?) {
    self.tripID = tripID
    self.current = current
    _from = State(initialValue: from)
    _day = State(initialValue: (from ?? .today()).localDate())
    _latest = State(initialValue: current)
  }

  var body: some View {
    NavigationStack {
      PaletteForm {
        DatePicker(copy("tripSetup.startDate"), selection: Binding(get: { day }, set: { day = $0; picked = true }),
          displayedComponents: .date)
          .datePickerStyle(.graphical)
        Section {
          Text(copy("tripPlanner.startDateNote"))
          if movedElsewhere, let from { Text(copy("tripPlanner.startDateMoved", ["date": shown(from)])) }
          if failed { Text(copy("tripPlanner.editFailed")) }
        }
        .font(.footnote)
        .foregroundStyle(palette.muted)
      }
      .disabled(busy)
      .sheetTitle(copy(from == nil ? "tripSetup.startDate" : "tripPlanner.changeStartDate"))
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(copy("common.cancel")) { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button(copy("common.save")) { save() }.disabled(busy || PlanDay(day) == from)
        }
      }
    }
    .socialOperation(gate, failure: copy("tripPlanner.editFailed"), close: copy("common.close"))
    .onChange(of: current) { _, current in
      latest = current
      if !busy { adopt(current) }
    }
  }

  private func adopt(_ latest: PlanDay?) {
    guard let latest, latest != from else { return }
    if !picked { day = latest.localDate() }
    from = latest
    movedElsewhere = true
    AccessibilityNotification.Announcement(copy("tripPlanner.startDateMoved", ["date": shown(latest)])).post()
  }

  private func shown(_ day: PlanDay) -> String {
    day.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated).year().locale(locale))
  }

  private func save() {
    let to = PlanDay(day)
    busy = true
    failed = false
    Task {
      defer { busy = false }
      do {
        try await backend.setTripStartDate(tripID, from: from?.key, to: to.key)
        from = to
        Analytics.capture("trip_plan_start_changed")
        dismiss()
      } catch {
        if SaveFailure(error) == .proRequired { return gate.askToPurchase { save() } }
        failed = true
        AccessibilityNotification.Announcement(copy("tripPlanner.editFailed")).post()
        adopt(latest)
      }
    }
  }
}

private struct SharedTripLink: Identifiable {
  let url: URL
  var id: URL { url }
}
