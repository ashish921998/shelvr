import MapKit
import ShelvrKit
import SwiftUI

struct SaveSpotRevealView: View {
  let id: String
  let finish: (String?) -> Void
  var fix: () -> Void = {}
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @State private var save: LibrarySave?
  @State private var loaded = false
  @State private var started = Date()
  @State private var ready: Date?
  @State private var reported = false
  @State private var staged: [StagedPin] = []
  @State private var undo: EditablePlace?
  @State private var written = 0
  @State private var pinCount = 0
  @State private var latched: String?
  @State private var left = false
  @State private var editing = false
  @State private var busy = false
  @State private var shown = false
  @State private var failedExit: Exit?
  @State private var writes = Writes()
  @AppStorage(SpotsPrototype.key) private var spotsVariant = "A"

  var body: some View {
    TimelineView(.periodic(from: started, by: 0.5)) { context in
      switch reveal(at: context.date) {
      case .finding: ProgressView(copy("spots.finding"))
      case .map: Color.clear.task {
        report("share_spots_skipped", ["reason": SaveSpotReveal.skipReason(save: save, loaded: loaded,
          waited: context.date.timeIntervalSince(started)), "waited_ms": waited(context.date)])
        finish(nil)
      }
      case let .spots(city, pins):
        let shown = pins.filter { pin in !staged.contains { SpotRemoval.samePin(pin, $0) } }
        Group { if spotsVariant == "A" { PaletteList {
          if !shown.isEmpty {
            Map {
              ForEach(Array(shown.enumerated()), id: \.offset) { _, pin in
                if let lat = pin.lat, let lng = pin.lng {
                  Marker(pin.name, coordinate: .init(latitude: lat, longitude: lng))
                }
              }
            }.frame(height: 245).listRowInsets(.init())
          }
          ForEach(Array(shown.enumerated()), id: \.offset) { _, pin in
            HStack {
              Label(pin.name, systemImage: "mappin")
              Spacer()
              Button { remove(pin, among: pins) } label: { Image(systemName: "xmark") }
                .buttonStyle(.borderless).foregroundStyle(.secondary).disabled(busy)
                .accessibilityLabel(copy("spots.removePlace", ["name": pin.name]))
            }
          }
          if shown.isEmpty { Text(copy("spots.noneLeft")).foregroundStyle(.secondary) }
          if !shown.isEmpty {
            Button(copy("spots.openCity", ["city": city])) {
              Analytics.capture("share_spots_city_opened", ["pin_count": shown.count])
              Task { await leaveAfterWrite(.city(city)) }
            }.disabled(busy)
          }
          Button(copy("common.done")) { Task { await leaveAfterWrite(.done) } }.disabled(busy)
          Button(copy("spots.fixPlaces")) {
            Analytics.capture("share_spots_fix_opened", ["pin_count": pinCount, "staged_removals": staged.count])
            Task { await leaveAfterWrite(.fix) }
          }
            .font(.footnote).foregroundStyle(.secondary).disabled(busy)
          if busy { ProgressView() }
        } } else { prototype(city: city, pins: pins, shown: shown) } }
        .overlay(alignment: .top) { SpotsPrototypeSwitcher().padding(.top, 4) }
        .navigationTitle(spotsVariant == "A" ? copy("spots.addedTo", ["city": city]) : "")
        .task { latched = city; pinCount = pins.count; report("share_spots_revealed", ["pin_count": pins.count, "waited_ms": waited(context.date)]) }
        .safeAreaInset(edge: .bottom) {
          if let undo {
            HStack {
              Text(copy("cityMap.removedPlace", ["name": undo.name]))
              Spacer()
              Button(copy("common.undo")) { restore(undo) }
            }.padding().background(.regularMaterial, in: .rect(cornerRadius: 12)).padding()
            .task(id: undo) {
              do { try await Task.sleep(for: .seconds(6)) } catch { return }
              self.undo = nil
            }
          } else if let failedExit {
            HStack {
              Text(copy("errors.tryAgain"))
              Spacer()
              let retry: Exit = if case .city(_) = failedExit, save?.status == "ready" { shown.isEmpty ? .done : .city(city) } else { failedExit }
              Button(copy("common.retry")) { Task { await leaveAfterWrite(retry) } }.disabled(busy)
            }.padding().background(.regularMaterial, in: .rect(cornerRadius: 12)).padding()
          }
        }
      }
    }
    .onAppear { editing = false; shown = true }
    .onDisappear { shown = false; if !editing { leave("back") } }
    .task {
      do {
        for try await entry in backend.librarySave(id: id) {
          guard !Task.isCancelled else { return }
          if ready == nil, entry?.status == "ready" { ready = .now }
          save = entry
          loaded = true
        }
      } catch { if !Task.isCancelled { loaded = true; if save?.status != "ready" { save = nil } } }
    }
  }

  private func reveal(at now: Date) -> SaveSpotReveal {
    let result = SaveSpotReveal.result(save: save, loaded: loaded, waited: now.timeIntervalSince(started),
      readyFor: ready.map { now.timeIntervalSince($0) } ?? 0)
    if case .spots = result { return result }
    return latched.map { .spots($0, []) } ?? result
  }

  @ViewBuilder private func prototype(city: String, pins: [EditablePlace], shown: [EditablePlace]) -> some View {
    let model = SpotsPrototypeModel(
      city: city, pins: pins, shown: shown, busy: busy,
      isRemoved: { pin in staged.contains { SpotRemoval.samePin(pin, $0) } },
      remove: { remove($0, among: pins) },
      restore: { restore($0) },
      openCity: {
        Analytics.capture("share_spots_city_opened", ["pin_count": shown.count])
        Task { await leaveAfterWrite(shown.isEmpty ? .done : .city(city)) }
      },
      done: { Task { await leaveAfterWrite(.done) } },
      fix: {
        Analytics.capture("share_spots_fix_opened", ["pin_count": pinCount, "staged_removals": staged.count])
        Task { await leaveAfterWrite(.fix) }
      }
    )
    switch spotsVariant {
    case "B": SpotsMapFirst(model: model)
    case "C": SpotsChecklist(model: model)
    default: SpotsOneAtATime(model: model)
    }
  }

  private func remove(_ pin: EditablePlace, among pins: [EditablePlace]) {
    Analytics.capture("share_spots_place_removed", ["pin_count": pinCount])
    staged.append(SpotRemoval.stage(pin, among: pins))
    undo = pin
  }

  private func restore(_ pin: EditablePlace) {
    Analytics.capture("share_spots_place_restored", ["pin_count": pinCount])
    if let index = staged.lastIndex(where: { $0.place == pin }) { staged.remove(at: index) }
    undo = nil
  }

  private func leaveAfterWrite(_ action: Exit) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    failedExit = nil
    guard await persist().value else {
      failedExit = action
      return
    }
    guard shown else { return }
    switch action {
    case .done:
      log("done")
      finish(nil)
    case let .city(city):
      log("city")
      finish(city)
    case .fix:
      log("fix")
      editing = true
      fix()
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

private enum Exit {
  case done, city(String), fix
}

@MainActor private final class Writes {
  var last: Task<Bool, Never>?
}
