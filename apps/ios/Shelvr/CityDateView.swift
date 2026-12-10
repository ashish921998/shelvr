import MapKit
import ShelvrKit
import SwiftUI

struct CityDateView: View {
  private struct PlansRequest: Equatable { let day: PlanDay?; let attempt: Int }
  let city: String
  let listID: String?
  let selectedDate: PlanDay?
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.locale) private var locale
  @Environment(\.palette) private var palette
  @State private var result: CityDate?
  @State private var evening: Evening?
  @State private var triedFirst = Set<Int>()
  @State private var triedSecond = Set<Int>()
  @State private var busy = false
  @State private var failed = false
  @State private var gate = SocialOperation(placement: "make_plan")
  @State private var picking = false
  @State private var starts: [DateStart]?
  @State private var lockedFirst = false
  @State private var anchorFailed = false
  @State private var loadAttempt = 0
  @State private var dayPlans: [SavedDatePlan]?
  @State private var plansFailed = false
  @State private var plansAttempt = 0
  @State private var kinds: [String]?

  private var dayLabel: String? {
    selectedDate?.formatted(.dateTime.weekday(.wide).month(.wide).day().locale(locale))
  }

  var body: some View {
    Group {
      if busy || result != nil { plan } else { kindPicker }
    }
    .navigationTitle(city)
      .task(id: PlansRequest(day: selectedDate, attempt: plansAttempt)) {
        dayPlans = nil
        plansFailed = false
        guard let selectedDate else { return }
        do { for try await plans in backend.savedDatePlans(from: selectedDate, to: selectedDate) { dayPlans = plans } }
        catch { if !Task.isCancelled { dayPlans = nil; plansFailed = true } }
      }
      .task(id: city) {
        guard listID == nil else { return }
        do { for try await kinds in backend.dateKinds(city: city) { self.kinds = kinds } } catch {}
      }
      .socialOperation(gate, failure: copy("datePlan.failed"), close: copy("common.close"))
    .sheet(isPresented: $picking) {
      NavigationStack {
        Group {
          if anchorFailed { Button(copy("common.retry")) { loadAttempt += 1 } }
          else if let starts {
            if starts.isEmpty { Text(copy("datePlan.firstUnavailable")) }
            else {
              PaletteList { ForEach(starts, id: \.self) { spot in
                Button(spot.name) { picking = false; Task { await generate("surprise", firstSpot: spot) } }
              } }
            }
          } else { ProgressView() }
        }
        .sheetTitle(copy("datePlan.pickFirst"))
        .toolbar { Button(copy("common.cancel")) { picking = false } }
        .task(id: loadAttempt) {
          anchorFailed = false
          do { for try await starts in backend.dateStarts(city: city, listID: listID) { self.starts = starts } }
          catch { if !Task.isCancelled { anchorFailed = true } }
        }
      }
      .paletteSheet()
    }
  }

  private var plan: some View {
    PaletteList {
      if let dayLabel { Label(dayLabel, systemImage: "calendar").font(.headline) }
      if busy { ProgressView(copy("datePlan.planning")) }
      else if let result {
        if let evening, result.stops.indices.contains(evening.first), result.stops.indices.contains(evening.second) {
          EveningMap(stops: [result.stops[evening.first], result.stops[evening.second]])
            .id(evening)
            .listRowInsets(EdgeInsets())
          stop(result, evening, first: true)
          stop(result, evening, first: false)
          ShareLink(item: [copy("datePlan.shareIntro", ["city": city]), result.stops[evening.first].name, result.stops[evening.second].name].joined(separator: "\n")) {
            Label(copy("datePlan.send"), systemImage: "square.and.arrow.up")
          }
          if let selectedDate, let dayLabel, let dayPlans {
            let stops = [result.stops[evening.first], result.stops[evening.second]]
            SaveToDayRow(city: city, listID: listID, day: selectedDate, label: dayLabel, stops: stops, saved: dayPlans.contains { $0.matches(stops) })
              .id(selectedDate)
          } else if plansFailed {
            Button(copy("common.retry")) { plansAttempt += 1 }
          }
        } else {
          let noPair = result.status == "no_pair"
          ContentUnavailableView(copy(lockedFirst ? "datePlan.tryAnotherFirst" : noPair ? "datePlan.noPairTitle" : "datePlan.noAnchorTitle"), systemImage: "mappin.slash",
            description: Text(copy(lockedFirst ? "datePlan.firstUnavailable" : noPair ? "datePlan.noPairBody" : result.kind == "classic" ? "datePlan.noAnchorClassic" : "datePlan.noAnchorLowkey", ["city": city])))
        }
        Button(copy(lockedFirst && evening == nil ? "datePlan.pickFirst" : "datePlan.changeKind")) {
          if lockedFirst && evening == nil { picking = true }
          self.result = nil; self.evening = nil
          lockedFirst = false
        }
      }
    }
  }

  private var kindPicker: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 12) {
        VStack(alignment: .leading, spacing: 4) {
          Text(copy("datePlan.title", ["city": city])).font(.title2.bold()).foregroundStyle(palette.foreground)
            .accessibilityAddTraits(.isHeader)
          Text(dayLabel ?? copy("plan.pickerBody")).font(.subheadline).foregroundStyle(palette.muted)
        }
        .padding(.bottom, 6)
        if kinds?.isEmpty == true {
          ContentUnavailableView(copy("datePlan.noAnchorTitle"), systemImage: "mappin.slash",
            description: Text(copy("datePlan.noAnchorClassic", ["city": city])))
        }
        ForEach([
          ("classic", copy("datePlan.classic"), copy("datePlan.classicHint"), "fork.knife"),
          ("lowkey", copy("datePlan.lowkey"), copy("datePlan.lowkeyHint"), "cup.and.saucer.fill"),
          ("surprise", copy("datePlan.surprise"), copy("datePlan.surpriseHint"), "sparkles"),
        ].filter { offered($0.0) }, id: \.0) { kind, title, hint, symbol in
          HomeActionCard(title: title, detail: hint, symbol: symbol, palette: palette) { Task { await generate(kind) } }
        }
        Button { picking = true } label: {
          Label(copy("datePlan.pickFirst"), systemImage: "mappin.and.ellipse")
            .font(.subheadline.bold()).frame(maxWidth: .infinity).frame(minHeight: 44)
        }
        .buttonStyle(.bordered).buttonBorderShape(.capsule).tint(palette.primaryText)
        if failed { Text(copy("datePlan.failed")).font(.subheadline).foregroundStyle(palette.muted) }
      }
      .padding(20)
    }
  }

  private func offered(_ kind: String) -> Bool {
    guard let kinds else { return true }
    return kind == "surprise" ? kinds.count > 1 : kinds.contains(kind)
  }

  private func stop(_ date: CityDate, _ current: Evening, first: Bool) -> some View {
    let index = first ? current.first : current.second
    let spot = date.stops[index]
    let next = date.swap(current, first: first, tried: first ? triedFirst : triedSecond)
    return VStack(alignment: .leading, spacing: 12) {
      HStack(alignment: .top, spacing: 12) {
        StopPhoto(point: .init(latitude: spot.lat, longitude: spot.lng))
          .frame(width: 72, height: 72)
          .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
          .overlay(alignment: .topLeading) { StopNumber(number: first ? 1 : 2).offset(x: -6, y: -6) }
        VStack(alignment: .leading, spacing: 4) {
          Text(spot.name).font(.headline)
          if let why = spot.why { Text(why).font(.subheadline).foregroundStyle(.secondary) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      HStack(spacing: 8) {
        Button {
          Analytics.capture("date_plan_stop_opened", ["source": spot.source, "action": "maps"])
          let item = MKMapItem(placemark: MKPlacemark(coordinate: .init(latitude: spot.lat, longitude: spot.lng)))
          item.name = spot.name
          item.openInMaps()
        } label: { Label(copy("plan.openMaps"), systemImage: "map").labelStyle(.iconOnly) }
          .accessibilityLabel(copy("plan.openMapsFor", ["name": spot.name]))
        if let next, !(first && lockedFirst) {
          Button {
          if first { triedFirst = date.nextRound(triedFirst, from: index, to: next.first); triedSecond = [] }
          else { triedSecond = date.nextRound(triedSecond, from: index, to: next.second); triedFirst = [] }
          Analytics.capture("date_plan_swapped", ["slot": first ? "first" : "second", "swapped": true])
          evening = next
          } label: { Label(copy("datePlan.changeFor", ["name": spot.name]), systemImage: "arrow.triangle.2.circlepath") }
        }
      }
      .font(.subheadline.weight(.semibold))
      .labelStyle(.titleAndIcon)
      .buttonStyle(.bordered)
      .buttonBorderShape(.capsule)
      .lineLimit(1)
      .minimumScaleFactor(0.85)
    }
    .padding(.vertical, 4)
  }

  private func generate(_ kind: String, firstSpot: DateStart? = nil, canOffer: Bool = true) async {
    guard !busy, let owner = backend.userID else { return }
    let session = backend.sessionGeneration
    busy = true
    Analytics.capture("date_plan_started", ["kind": kind])
    defer { busy = false }
    failed = false
    do {
      let plan = try await backend.planDate(city: city, kind: kind, locale: copy.locale, listID: listID, firstSpot: firstSpot)
      guard !Task.isCancelled, backend.userID == owner, backend.sessionGeneration == session else { return }
      lockedFirst = firstSpot != nil
      Analytics.capture("date_plan_made", ["kind": plan.kind, "asked": kind, "status": plan.status, "evenings": plan.evenings.count, "suggested": plan.stops.filter { $0.source == "suggested" }.count])
      result = plan
      evening = plan.evenings.first
      triedFirst = []; triedSecond = []
    } catch {
      guard !Task.isCancelled, backend.userID == owner, backend.sessionGeneration == session else { return }
      Analytics.capture("date_plan_failed", ["reason": PastedLink.planningFailure(error)])
      if canOffer, SaveFailure(error) == .proRequired {
        gate.askToPurchase { await generate(kind, firstSpot: firstSpot, canOffer: false) }
      } else { failed = true }
    }
  }
}

private struct SaveToDayRow: View {
  let city: String
  let listID: String?
  let day: PlanDay
  let label: String
  let stops: [EveningStop]
  let saved: Bool
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @State private var saving = false
  @State private var failed = false
  @State private var savedPairs = Set<[Double]>()

  var body: some View {
    Group { row }
      .onChange(of: saved) { _, now in if now { savedPairs.removeAll() } }
  }

  @ViewBuilder private var row: some View {
    if saved || savedPairs.contains(pair) {
      Label(copy("datePlan.savedToDay", ["day": label]), systemImage: "checkmark.circle.fill")
    } else {
      Button {
        Task { await save() }
      } label: {
        Label(copy("datePlan.saveToDay", ["day": label]), systemImage: "calendar.badge.plus")
      }.disabled(saving)
    }
    if failed { Text(copy("datePlan.saveFailed")) }
  }

  private var pair: [Double] { stops.flatMap { [$0.lat, $0.lng] } }

  private func save() async {
    guard !saving, let owner = backend.userID else { return }
    let session = backend.sessionGeneration
    saving = true
    failed = false
    defer { saving = false }
    do {
      try await backend.saveDatePlan(city: city, day: day, stops: stops, listID: listID)
      guard backend.userID == owner, backend.sessionGeneration == session else { return }
      if !saved { savedPairs.insert(pair) }
    } catch {
      guard backend.userID == owner, backend.sessionGeneration == session else { return }
      Analytics.capture("date_plan_save_failed", ["reason": PastedLink.planningFailure(error)])
      failed = true
    }
  }
}

private struct EveningMap: View {
  let stops: [EveningStop]

  var body: some View {
    Map(initialPosition: .automatic, interactionModes: []) {
      ForEach(Array(stops.enumerated()), id: \.offset) { index, stop in
        Marker(stop.name, monogram: Text("\(index + 1)"), coordinate: .init(latitude: stop.lat, longitude: stop.lng))
      }
    }
    .frame(height: 180)
    .accessibilityHidden(true)
  }
}

private struct StopNumber: View {
  let number: Int

  var body: some View {
    Text("\(number)").font(.caption.bold()).foregroundStyle(.white)
      .frame(width: 24, height: 24).background(Circle().fill(.black))
      .overlay(Circle().stroke(.white, lineWidth: 2))
      .accessibilityHidden(true)
  }
}

private struct StopPhoto: View {
  let point: CLLocationCoordinate2D
  @State private var image: UIImage?

  var body: some View {
    let source = PlacePhotos.Source.spot(point)
    Group {
      if let image = image ?? PlacePhotos.shared.cached(source) { Image(uiImage: image).resizable().scaledToFill() }
      else { Color.secondary.opacity(0.15).overlay { Image(systemName: "mappin").foregroundStyle(.secondary) } }
    }
    .task(id: source.id) {
      image = nil
      let loaded = await PlacePhotos.shared.photo(for: source)
      if !Task.isCancelled { image = loaded }
    }
    .accessibilityHidden(true)
  }
}
