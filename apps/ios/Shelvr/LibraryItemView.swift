import MapKit
import ShelvrKit
import SwiftUI

struct LibraryItemView: View {
  let id: String
  var from: String?
  var open: (String) -> Void = { _ in }
  @Environment(\.scenePhase) private var phase
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.dismiss) private var dismiss
  @Environment(\.palette) private var palette
  @State private var confirmingDelete = false
  @State private var busy = false
  @State private var message = ""
  @State private var save: LibrarySave?
  @State private var loaded = false
  @State private var failed = false
  @State private var attempt = 0
  @State private var recorded = false
  @State private var retryGate = SocialOperation(placement: "item_detail")
  @State private var cover: AsyncImagePhase = .empty
  @State private var openPlace: MapPlace?
  @State private var someUnplaced = false
  @State private var aiKnownOn = false

  private var openable: Bool { save?.status == "ready" && phase == .active }

  private var back: some View {
    Button { dismiss() } label: { CoverButton(symbol: "chevron.left").frame(minWidth: 44, minHeight: 44) }
      .buttonStyle(HomeChromePressStyle())
      .foregroundStyle(.primary)
      .accessibilityLabel(copy("common.back"))
  }

  var body: some View {
    Group {
      if failed { Button(copy("common.retry")) { attempt += 1 } }
      else if let save { detail(save, palette: palette) }
      else if loaded { ContentUnavailableView(copy("common.unavailable"), systemImage: "bookmark.slash") }
      else { ProgressView() }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(palette.background.ignoresSafeArea())
    .overlay(alignment: .topLeading) { back.padding(.leading, 12) }
    .overlay(alignment: .topTrailing) { if let save { more(save).padding(.trailing, 12) } }
    .toolbar(.hidden, for: .navigationBar)
    .background { SwipeBackWhenBarHidden() }
    .socialOperation(retryGate, failure: copy("errors.retryTitle"), close: copy("common.close"))
    .confirmationDialog(copy("item.deleteTitle"), isPresented: $confirmingDelete, titleVisibility: .visible) {
      Button(copy("item.deleteEverywhere"), role: .destructive) { Task { await remove() } }
      Button(copy("common.cancel"), role: .cancel) {}
    } message: { Text(copy("item.deleteBody")) }
    .onAppear(perform: recordOpen)
    .onDisappear { recorded = false }
    .onChange(of: openable) { recordOpen() }
    .task(id: "\(id)-\(attempt)") {
      save = nil; loaded = false; failed = false
      do {
        for try await save in backend.librarySave(id: id) {
          guard !Task.isCancelled else { return }
          self.save = save; loaded = true
        }
      } catch { if !Task.isCancelled { failed = true } }
    }
    .sheet(item: $openPlace) { place in
      MapPlaceSheet(place: place, todayHours: place.todayHours) { route in
        openPlace = nil
        if route != "/item/" + id { open(route) }
      }
      .environment(\.palette, palette.raised)
    }
  }

  private func detail(_ save: LibrarySave, palette: HomeChromePalette) -> some View {
    let pins = save.placePins ?? []
    let coverURL = save.coverURL
    return ScrollView {
      VStack(spacing: 16) {
        if let coverURL {
          SavePhotoPreview(url: coverURL, phase: cover, title: save.name(copy: copy))
            .frame(width: 252)
            .shadow(color: palette.shadow.opacity(0.18), radius: 18, y: 8)
            .id(coverURL).padding(.top, 8)
        }
        else { Color.clear.frame(height: 48) }
        VStack(spacing: 8) {
          Text(save.heading(copy: copy))
            .font(.title.bold()).multilineTextAlignment(.center)
            .accessibilityLabel(save.name(copy: copy))
            .accessibilityAddTraits(.isHeader)
          MetaLine(parts: metaParts(save, pins: pins))
        }
        .frame(maxWidth: .infinity)
        if save.status == "processing" { Label(copy("item.reading"), systemImage: "clock") }
        if save.status == "failed" { Text(copy("homePlaces.reviewFailed")) }
        if let note = save.note { Text(note).textSelection(.enabled) }
        if let url = save.sourceURL { sourceRow(save, url: url, palette: palette) }
        ForEach(Array(pins.enumerated()), id: \.offset) { _, pin in
          let place = MapPlace.saved(itemID: save.id, pin: pin)
          PlaceRow(pin: pin, palette: palette, open: place.map { place in { openPlace = place } })
        }
        if someUnplaced, aiKnownOn, save.status == "ready", let link = AppLink("/edit-save-places?itemId=" + id) {
          HStack {
            Label(copy("item.unplacedPlaces"), systemImage: "mappin.slash").font(.subheadline)
            Spacer()
            NavigationLink(value: link) { Text(copy("item.fixPlaces")).bold() }
              .accessibilityHint(copy("placeCorrection.title"))
          }
          .foregroundStyle(palette.muted).padding(.horizontal, 4)
        }
        detailsSection(save, palette: palette)
        if save.enrichment == "partial" {
          Text(copy("item.partial")).font(.footnote).foregroundStyle(palette.muted)
            .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 4)
        }
        LibraryItemContents(save: save)
        if pins.contains(where: { $0.lat != nil && $0.lng != nil }) { PinsMap(pins: pins) }
        TimelineView(.periodic(from: .now, by: 30)) { time in
          if save.canRetry(at: time.date) {
            Button(copy("common.retry")) { retryGate.run { try await retry() } }
              .disabled(busy || retryGate.busy)
          }
        }
        if !message.isEmpty { Text(message).foregroundStyle(.secondary) }
      }
      .font(.body)
      .foregroundStyle(palette.foreground)
      .frame(maxWidth: .infinity).padding(.horizontal, 16).padding(.bottom, 24)
    }
    .background(alignment: .top) {
      if coverURL != nil {
        CoverWash(height: 460, opacity: 0.7) { cover.image?.resizable().scaledToFill() }.ignoresSafeArea(edges: .top)
      }
    }
    .task(id: coverURL) { await loadCover(coverURL) }
    .task {
      do {
        for try await allowed in backend.aiAllowed() where !Task.isCancelled { aiKnownOn = allowed }
      } catch { aiKnownOn = false }
    }
    .task(id: id) {
      do {
        for try await names in backend.unplacedPlaces(id) where !Task.isCancelled { someUnplaced = !(names ?? []).isEmpty }
      } catch { someUnplaced = false }
    }
    .safeAreaPadding(.top, 52)
    .safeAreaInset(edge: .bottom) { bottomBar(save, pins: pins, palette: palette) }
  }

  private func metaParts(_ save: LibrarySave, pins: [EditablePlace]) -> [MetaLine.Part] {
    var parts: [MetaLine.Part] = []
    if let city = save.cities?.first { parts.append(.init(icon: .pin, text: city)) }
    if !pins.isEmpty { parts.append(.init(icon: .system("mappin.and.ellipse"), text: copy("passport.placesCount", count: pins.count))) }
    parts.append(.init(icon: .system("calendar"), text: save.created.formatted(.dateTime.month(.abbreviated).day())))
    return parts
  }

  private func sourceRow(_ save: LibrarySave, url: URL, palette: HomeChromePalette) -> some View {
    let host = url.host ?? ""
    return Link(destination: url) {
      TileRow(title: copy("item.savedFrom", ["source": save.siteName ?? host]), subtitle: host, palette: palette) {
        Image(systemName: "link").font(.title3).foregroundStyle(palette.primaryText)
          .frame(width: ShelvrStyle.tileSide, height: ShelvrStyle.tileSide).background(palette.background, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
      }
      .padding(10).frame(minHeight: 44)
      .pill(palette, radius: 30)
      .contentShape(RoundedRectangle(cornerRadius: 30, style: .continuous))
    }
    .buttonStyle(HomeChromePressStyle())
    .foregroundStyle(palette.foreground)
    .environment(\.openURL, OpenURLAction { _ in
      Analytics.itemAction(save, "open_source")
      return .systemAction
    })
  }

  @ViewBuilder
  private func detailsSection(_ save: LibrarySave, palette: HomeChromePalette) -> some View {
    let extra = save.note == nil ? save.content.flatMap { $0 == save.description ? nil : $0 } : nil
    if save.description?.isEmpty == false || extra?.isEmpty == false {
      VStack(alignment: .leading, spacing: 8) {
        Text(copy("item.details")).font(.headline.bold()).accessibilityAddTraits(.isHeader)
        if let description = save.description { Text(description).foregroundStyle(palette.muted) }
        if let extra { Text(extra).foregroundStyle(palette.muted) }
      }
      .textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 4)
    }
  }

  private func more(_ save: LibrarySave) -> some View {
    Menu {
      if save.status == "ready", let link = AppLink("/edit-save-places?itemId=" + id) {
        NavigationLink(value: link) { Label(copy("placeCorrection.title"), systemImage: "pencil") }
      }
      shareLink(save) { Label(copy("common.share"), systemImage: "square.and.arrow.up") }
      Button(copy("common.delete"), role: .destructive) { confirmingDelete = true }
        .disabled(busy)
    } label: { CoverButton(symbol: "ellipsis").frame(minWidth: 44, minHeight: 44) }
      .foregroundStyle(.primary)
      .accessibilityLabel(copy("item.actions"))
  }

  @ViewBuilder
  private func shareLink<Label: View>(_ save: LibrarySave, @ViewBuilder label: () -> Label) -> some View {
    if let url = save.sourceURL { ShareLink(item: url, label: label) }
    else { ShareLink(item: save.name(copy: copy), label: label) }
  }

  private func planLink(_ save: LibrarySave, pins: [EditablePlace]) -> AppLink? {
    guard let city = save.cities?.first, !pins.isEmpty else { return nil }
    return .goOut(city: city)
  }

  @ViewBuilder
  private func bottomBar(_ save: LibrarySave, pins: [EditablePlace], palette: HomeChromePalette) -> some View {
    let plan = planLink(save, pins: pins)
    let url = save.sourceURL
    if plan != nil || url != nil {
      HStack(spacing: 12) {
        if let plan {
          NavigationLink(value: plan) {
            Label(copy("plan.make"), systemImage: "point.3.connected.trianglepath.dotted").frame(maxWidth: .infinity)
          }.inkButton(palette)
        } else if let url {
          Link(destination: url) {
            Label(copy("item.openSite", ["site": save.siteName ?? url.host ?? ""]), systemImage: "arrow.up.right.square")
              .frame(maxWidth: .infinity)
          }
          .inkButton(palette)
          .environment(\.openURL, OpenURLAction { _ in
            Analytics.itemAction(save, "open_source")
            return .systemAction
          })
        }
        shareLink(save) {
          CoverButton(symbol: "square.and.arrow.up", size: 52, fill: AnyShapeStyle(palette.frame))
            .shadow(color: palette.shadow.opacity(0.14), radius: 8, y: 3)
            .frame(minWidth: 44, minHeight: 44)
        }
        .foregroundStyle(palette.foreground)
        .accessibilityLabel(copy("common.share"))
      }
      .padding(.horizontal, 16).padding(.vertical, 8)
    }
  }

  private func retry() async throws {
    guard !busy, let owner = backend.userID else { return }
    let session = backend.sessionGeneration
    busy = true
    defer { busy = false }
    do {
      let outcome = try await backend.retrySave(id)
      guard !Task.isCancelled, backend.userID == owner, backend.sessionGeneration == session else { return }
      message = outcome.messageKey.map { copy($0) } ?? ""
    } catch {
      guard !Task.isCancelled, backend.userID == owner, backend.sessionGeneration == session else { return }
      throw error
    }
  }

  private func loadCover(_ url: URL?) async {
    cover = .empty
    guard let url else { return }
    do {
      let (data, _) = try await URLSession.shared.data(from: url)
      guard let image = UIImage(data: data) else { throw URLError(.cannotDecodeContentData) }
      if !Task.isCancelled { cover = .success(Image(uiImage: image)) }
    } catch {
      if !Task.isCancelled { cover = .failure(error) }
    }
  }

  private func recordOpen() {
    guard !recorded, openable, let save else { return }
    recorded = true
    Analytics.itemOpened(save, source: from)
  }

  private func remove() async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    let deleted = save
    let generation = backend.sessionGeneration
    do {
      try await backend.deleteSave(id)
      if let deleted, generation == backend.sessionGeneration { Analytics.itemDeleted(deleted, surface: "item_detail") }
      dismiss()
    }
    catch { message = copy("item.deleteFailed") }
  }
}

private struct PlaceRow: View {
  let pin: EditablePlace
  let palette: HomeChromePalette
  let open: (() -> Void)?
  @Environment(\.copy) private var copy
  @State private var mapsUnavailable = false

  private var coordinate: CLLocationCoordinate2D? {
    guard let lat = pin.lat, let lng = pin.lng else { return nil }
    return .init(latitude: lat, longitude: lng)
  }

  var body: some View {
    HStack(spacing: 12) {
      if let open {
        Button(action: open) { info.contentShape(Rectangle()) }
          .buttonStyle(HomeChromePressStyle())
          .foregroundStyle(palette.foreground)
      } else {
        info
      }
      if let coordinate {
        Button {
          let item = MKMapItem(placemark: MKPlacemark(coordinate: coordinate))
          item.name = pin.name
          mapsUnavailable = !item.openInMaps()
        } label: {
          CoverButton(symbol: "location.fill", fill: AnyShapeStyle(palette.background))
            .frame(minWidth: 44, minHeight: 44)
        }
        .buttonStyle(HomeChromePressStyle())
        .foregroundStyle(palette.foreground)
        .accessibilityLabel(copy("plan.openMapsFor", ["name": pin.name]))
      }
    }
    .padding(10)
    .frame(maxWidth: .infinity, alignment: .leading)
    .pill(palette, radius: 30)
    .alert(copy("common.unavailable"), isPresented: $mapsUnavailable) { Button(copy("common.close")) {} }
  }

  private var info: some View {
    TileRow(title: pin.name, subtitle: pin.city, subtitleLines: nil, palette: palette) {
      PlacePinGlyph().foregroundStyle(palette.primaryText)
        .frame(width: ShelvrStyle.tileSide, height: ShelvrStyle.tileSide)
        .background(palette.background)
    } trailing: {
      EmptyView()
    }
  }
}

private struct PinsMap: View {
  let pins: [EditablePlace]

  var body: some View {
    Map {
      ForEach(Array(pins.enumerated()), id: \.offset) { _, pin in
        if let lat = pin.lat, let lng = pin.lng { Marker(pin.name, coordinate: .init(latitude: lat, longitude: lng)) }
      }
    }
    .frame(height: 220)
    .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
  }
}

private struct SwipeBackWhenBarHidden: UIViewControllerRepresentable {
  final class Controller: UIViewController {
    private var saved: UIGestureRecognizerDelegate?

    override func viewDidAppear(_ animated: Bool) {
      super.viewDidAppear(animated)
      guard let recognizer = navigationController?.interactivePopGestureRecognizer else { return }
      saved = recognizer.delegate
      recognizer.delegate = nil
    }

    override func viewWillDisappear(_ animated: Bool) {
      super.viewWillDisappear(animated)
      navigationController?.interactivePopGestureRecognizer?.delegate = saved
    }
  }

  func makeUIViewController(context: Context) -> Controller { Controller() }
  func updateUIViewController(_ controller: Controller, context: Context) {}
}
