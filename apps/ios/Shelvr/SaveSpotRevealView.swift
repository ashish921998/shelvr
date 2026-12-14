import MapKit
import ShelvrKit
import SwiftUI

struct SaveSpotRevealView: View {
  let id: String
  let finish: (String?) -> Void
  var fix: () -> Void = {}
  var skip: (() -> Void)?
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
  @State private var selected: String?
  @State private var camera: MapCameraCommand?
  @State private var userMoved = false
  @Environment(\.palette) private var palette
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    TimelineView(.periodic(from: started, by: 0.5)) { context in
      switch reveal(at: context.date) {
      case .finding: ProgressView(copy("spots.finding"))
      case .map: Color.clear.task {
        report("share_spots_skipped", ["reason": SaveSpotReveal.skipReason(save: save, loaded: loaded,
          waited: context.date.timeIntervalSince(started)), "waited_ms": waited(context.date)])
        if let skip { skip() } else { finish(nil) }
      }
      case let .spots(city, pins):
        let kept = pins.filter { pin in !staged.contains { SpotRemoval.samePin(pin, $0) } }
        let places = kept.compactMap { MapPlace.saved(itemID: id, pin: $0) }
        VStack(spacing: 0) {
          MapCanvas(places: places, cameraCommand: camera, filters: MapFilters(), opening: nil, visited: [],
            selectedLabelID: selected, copy: copy, topControlsHeight: 0, bottomControlsHeight: 0,
            locateFrame: nil, onArea: { _, _ in }, onUserMove: { userMoved = true }, onPick: { selected = $0.id },
            onCluster: { selected = $0.first?.id }, onEmptyTap: { selected = nil }, photoPins: true)
            .ignoresSafeArea(edges: .top)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { _ in
              if !userMoved { camera = .init(action: .overview(places)) }
            }
          sheet(city: city, pins: pins, kept: kept)
            .padding(.top, -ShelvrStyle.Radius.story)
        }
          .navigationBarTitleDisplayMode(.inline)
          .task { latched = city; pinCount = pins.count; report("share_spots_revealed", ["pin_count": pins.count, "waited_ms": waited(context.date)]) }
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

  private func sheet(city: String, pins: [EditablePlace], kept: [EditablePlace]) -> some View {
    VStack(alignment: .leading, spacing: ShelvrStyle.Space.row) {
      VStack(alignment: .leading, spacing: 2) {
        Text(copy("spots.addedTo", ["city": city])).font(.title3.bold()).accessibilityAddTraits(.isHeader)
        if kept.isEmpty {
          Text(copy("spots.noneLeft")).font(.subheadline).foregroundStyle(palette.muted)
        } else {
          Text(copy("spots.count", count: kept.count)).font(.subheadline).foregroundStyle(palette.muted)
        }
      }
      .padding(.horizontal, ShelvrStyle.Space.screen)
      if !kept.isEmpty { cards(pins: pins, kept: kept) }
      let stacked = typeSize.isAccessibilitySize
      let layout = stacked ? AnyLayout(VStackLayout(spacing: ShelvrStyle.Space.related))
        : AnyLayout(HStackLayout(spacing: ShelvrStyle.Space.related))
      layout {
        if kept.isEmpty {
          Button(copy("common.done")) { Task { await leaveAfterWrite(.done) } }
            .buttonStyle(ShelvrPrimaryStyle(compact: true))
        } else {
          Button(copy("common.done")) { Task { await leaveAfterWrite(.done) } }
            .buttonStyle(SpotsSecondaryStyle(fill: stacked))
            .fixedSize(horizontal: !stacked, vertical: false)
          Button(copy("spots.openCity", ["city": city])) {
            Analytics.capture("share_spots_city_opened", ["pin_count": kept.count])
            Task { await leaveAfterWrite(.city(city)) }
          }
          .buttonStyle(ShelvrPrimaryStyle(compact: true))
        }
      }
      .padding(.horizontal, ShelvrStyle.Space.screen)
      Button {
        Analytics.capture("share_spots_fix_opened", ["pin_count": pinCount, "staged_removals": staged.count])
        Task { await leaveAfterWrite(.fix) }
      } label: {
        HStack(spacing: ShelvrStyle.Space.related) {
          Image(systemName: "mappin.and.ellipse").foregroundStyle(palette.muted).accessibilityHidden(true)
          Text(copy("spots.fixPlaces")).foregroundStyle(palette.primaryText)
          Spacer(minLength: 0)
          Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(palette.muted)
            .accessibilityHidden(true)
        }
        .font(.body.weight(.medium))
        .frame(minHeight: ShelvrStyle.hitTarget)
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .padding(.horizontal, ShelvrStyle.Space.screen)
      if let undo { undoBar(undo) } else if let failedExit { retryBar(failedExit, city: city, kept: kept) }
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

  private func cards(pins: [EditablePlace], kept: [EditablePlace]) -> some View {
    ScrollViewReader { reader in
      ScrollView(.horizontal, showsIndicators: false) {
        LazyHStack(spacing: ShelvrStyle.Space.related) {
          ForEach(Array(kept.enumerated()), id: \.offset) { _, pin in
            let place = MapPlace.saved(itemID: id, pin: pin)
            SpotCard(pin: pin, place: place, picked: place?.id == selected, wide: typeSize.isAccessibilitySize) {
              selected = place?.id
            } remove: {
              remove(pin, among: pins)
            }
            .id(place?.id)
          }
        }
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
    .task(id: undo) {
      do { try await Task.sleep(for: .seconds(6)) } catch { return }
      self.undo = nil
    }
  }

  private func retryBar(_ failedExit: Exit, city: String, kept: [EditablePlace]) -> some View {
    HStack {
      Text(copy("errors.tryAgain"))
      Spacer()
      let retry: Exit = if case .city(_) = failedExit, save?.status == "ready" { kept.isEmpty ? .done : .city(city) } else { failedExit }
      Button(copy("common.retry")) { Task { await leaveAfterWrite(retry) } }.bold()
    }
    .padding().background(palette.surface, in: .rect(cornerRadius: ShelvrStyle.Radius.tile))
    .padding(.horizontal, ShelvrStyle.Space.screen)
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

private struct SpotCard: View {
  let pin: EditablePlace
  let place: MapPlace?
  let picked: Bool
  let wide: Bool
  let pick: () -> Void
  let remove: () -> Void
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @State private var photo: UIImage?

  var body: some View {
    HStack(alignment: .top, spacing: ShelvrStyle.Space.related) {
      Button(action: pick) {
        VStack(alignment: .leading, spacing: ShelvrStyle.Space.related) {
          artwork
          VStack(alignment: .leading, spacing: 2) {
            Text(pin.name).font(.headline).lineLimit(2).multilineTextAlignment(.leading)
            if let detail { Text(detail).font(.caption).foregroundStyle(palette.muted).lineLimit(1) }
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityAddTraits(picked ? .isSelected : [])
      Button(action: remove) {
        Image(systemName: "minus").font(.footnote.weight(.bold)).foregroundStyle(palette.muted)
          .frame(width: 28, height: 28).background(palette.well, in: Circle())
          .frame(width: ShelvrStyle.hitTarget, height: ShelvrStyle.hitTarget, alignment: .topTrailing)
          .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityLabel(copy("spots.removePlace", ["name": pin.name]))
    }
    .padding([.leading, .vertical], ShelvrStyle.Space.row)
    .padding(.trailing, ShelvrStyle.Space.tight)
    .frame(width: wide ? 280 : 180, alignment: .topLeading)
    .background(palette.surface, in: .rect(cornerRadius: ShelvrStyle.Radius.card, style: .continuous))
    .overlay {
      RoundedRectangle(cornerRadius: ShelvrStyle.Radius.card, style: .continuous)
        .strokeBorder(picked ? palette.ink : .clear, lineWidth: 2)
    }
    .task(id: place?.id) {
      guard let place else { return }
      photo = await PlacePhotos.shared.photo(for: .lookAround(place))
    }
  }

  private var artwork: some View {
    Color(uiColor: MapPinPalette.color(for: nil)).opacity(0.12)
      .overlay {
        if let photo { Image(uiImage: photo).resizable().scaledToFill() }
        else { Text(place?.emoji ?? "📍").font(.title3) }
      }
      .frame(width: 40, height: 40)
      .clipShape(.rect(cornerRadius: ShelvrStyle.Radius.tile, style: .continuous))
      .accessibilityHidden(true)
  }

  private var detail: String? {
    guard let category = pin.category, let first = category.first else { return pin.city }
    let key = "placeCategory." + first.lowercased() + category.dropFirst()
    let label = copy(key)
    return label == key ? pin.city : label
  }
}

private struct SpotsSecondaryStyle: ButtonStyle {
  let fill: Bool
  @Environment(\.palette) private var palette
  @Environment(\.isEnabled) private var enabled

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.headline.bold())
      .padding(.horizontal, ShelvrStyle.Space.focus)
      .frame(maxWidth: fill ? .infinity : nil, minHeight: ShelvrStyle.compactPrimaryHeight)
      .foregroundStyle(palette.primaryText)
      .background(palette.surface, in: Capsule())
      .overlay { Capsule().strokeBorder(palette.border, lineWidth: 1) }
      .contentShape(Capsule())
      .opacity(enabled ? (configuration.isPressed ? 0.78 : 1) : 0.4)
  }
}

private enum Exit {
  case done, city(String), fix
}

@MainActor private final class Writes {
  var last: Task<Bool, Never>?
}
