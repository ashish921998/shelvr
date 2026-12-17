import CoreLocation
import MapKit
import ShelvrKit
import SwiftUI

struct SavedPlacesMap: View {
  let open: (String) -> Void
  @Binding var cityInView: String?
  @Binding var focus: MapFocus?
  @Binding var inspected: MapPlace?
  var barHeight: CGFloat = 0
  let searchFocusChanged: (Bool) -> Void
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.colorScheme) private var scheme
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.palette) private var palette
  @Environment(\.openURL) private var openURL
  @ScaledMetric(relativeTo: .body) private var searchControlHeight: CGFloat = 44
  @State private var saved: [MapPlace]?
  @State private var discoverResponse: AreaResponse?
  @State private var catalogResponse: CatalogResponse?
  @State private var failedCatalogRequest: CatalogRequest?
  @State private var catalogGeneration = UUID()
  @State private var visits: [MapVisit] = []
  @State private var discoverRequest = AreaRequest(area: .world)
  @State private var filters = MapFilters()
  @State private var thisSave: String?
  @State private var scopedReview: MapFocus?
  @State private var location = MapLocation()
  @State private var selectedLabelID: String?
  @State private var pinSheet: PinSheet?
  @State private var errors = Set<String>()
  @State private var retry = 0
  @State private var viewport: MapViewport?
  @State private var cameraCommand: MapCameraCommand?
  @State private var unsettledFocus: (request: MapFocus, shown: MapFocus.Target)?
  @State private var topControlsHeight: CGFloat = 50
  @State private var bottomControlsHeight: CGFloat = 48
  @State private var locateFrame: CGRect?
  @State private var searching = false
  @State private var resultsOpen = true
  @State private var reportedOpen = false
  @State private var starterReel: SampleReel?
  @State private var libraryLinks: [String?]?
  @State private var libraryFailed = false
  @FocusState private var focusedSearch: Bool

  private enum PinSheet: Identifiable {
    case cluster([MapPlace]), place(MapPlace)

    var id: String {
      switch self {
      case .cluster: "cluster"
      case .place(let place): place.id
      }
    }
  }

  var body: some View {
    let request = discoverRequest
    let discover = discoverResponse?.places ?? []
    let complete = discoverResponse?.request == request ? discoverResponse?.complete : nil
    let search = catalogRequest
    let catalog = catalogResponse?.request == search ? catalogResponse?.results : nil
    let catalogFailed = search != nil && failedCatalogRequest == search
    let personalPlaces = saved ?? []
    let scene = MapScene(saved: saved, discover: discover, visits: visits, filters: filters, catalog: catalog?.places ?? [],
      city: viewport?.city(among: personalPlaces), starter: starterReel.map { $0.mapPlaces(city: copy($0.cityKey)) } ?? [])
    let selected = scene.visible.first { $0.id == selectedLabelID }
    let overviewPlaces = scene.visible.filter(\.isSaved)
    MapCanvas(places: scene.visible, cameraCommand: cameraCommand, filters: scene.filters, opening: scene.opening,
      visited: scene.visited, selectedLabelID: selectedLabelID, copy: copy, topControlsHeight: topControlsHeight,
      bottomControlsHeight: focusedSearch ? 0 : bottomControlsHeight + barHeight,
      attributionOverlap: searching || showsRetry ? 0 : ShelvrStyle.hitTarget / 2 + ShelvrStyle.Space.related,
      locateFrame: searching ? nil : locateFrame,
      onArea: { updateDiscoverArea($0); viewport = $1 },
      onUserMove: cancelCameraRequests, onPick: openPlace, onCluster: { pinSheet = .cluster($0) },
      onEmptyTap: { selectedLabelID = nil })
      .background(palette.background)
      .ignoresSafeArea(.container)
      .sensoryFeedback(.selection, trigger: filters.kinds)
      .overlay(alignment: .top) {
        Group {
          if searching {
            searchPanel(scene, palette: palette,
              catalogLoading: search != nil && catalog == nil && !catalogFailed, catalogFailed: catalogFailed,
              showAttribution: catalog?.includesOverture == true)
          }
          else { mapHeader(scene, personalPlaces: personalPlaces, overviewPlaces: overviewPlaces, palette: palette) }
        }.onGeometryChange(for: CGFloat.self) { $0.size.height } action: { topControlsHeight = $0 }
      }
      .overlay(alignment: .bottom) {
        if !focusedSearch {
          mapFooter(scene, selected: selected, complete: complete, discoverIsEmpty: discover.isEmpty, palette: palette)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { bottomControlsHeight = $0 }
        }
      }
      .onChange(of: viewport?.city(among: personalPlaces), initial: true) { _, city in cityInView = city }
      .onChange(of: location.latestFix?.id) {
        if let fix = location.latestFix { moveCamera(.locate(fix.coordinate)) }
      }
      .onChange(of: focusedSearch) { _, focused in searchFocusChanged(focused) }
      .onChange(of: saved == nil ? nil : focus, initial: true) { _, request in
        if let request { show(request) }
      }
      .onChange(of: selectedLabelID.flatMap { id in saved?.first { $0.id == id } }, initial: true) { _, place in inspected = place }
      .onChange(of: saved) {
        if let review = scopedReview {
          let kept = filters.keepingScope(of: review, saved: saved ?? [])
          if kept != filters { filters = kept }
        }
        guard let pending = unsettledFocus, pending.request.reshows(after: pending.shown, in: saved ?? []) else { return }
        show(pending.request)
      }
      .onChange(of: saved != nil && (discoverResponse != nil || errors.contains("discover")), initial: true) { _, settled in
        guard settled, !reportedOpen, let saved else { return }
        reportedOpen = true
        let status = CLLocationManager().authorizationStatus
        Analytics.capture("map_opened", ["count": saved.count, "discover": discover.count,
          "located": status == .authorizedWhenInUse || status == .authorizedAlways,
          "opening": saved.isEmpty ? (starterReel == nil ? "default" : "starter") : "fit",
          "starter_city": saved.isEmpty ? starterReel?.id ?? "" : ""])
      }
      .onDisappear {
        searchFocusChanged(false)
        pinSheet = nil
        dropFocus()
        scopedReview = nil
      }
      .alert(copy("common.unavailable"), isPresented: $location.unavailable) {
        if locationDenied, let settings = URL(string: UIApplication.openSettingsURLString) {
          Button(copy("permissions.openSettings")) { openURL(settings) }
        }
        Button(copy("common.close"), role: .cancel) {}
      } message: {
        if locationDenied { Text(copy("permissions.locationUsage")) }
      }
      .sheet(item: $pinSheet) { destination in
        switch destination {
        case .cluster(let places):
          PaletteList { ForEach(places) { place in Button(place.name) { openPlace(place) } } }
            .presentationDetents([.medium, .large])
            .paletteSheet()
        case .place(let place):
          let places = place.isSaved ? personalPlaces : discover
          let hours = places.first { $0.id == place.id }?.todayHours
          MapPlaceSheet(place: place, todayHours: hours, userCoordinate: location.latestFix?.coordinate,
            visitCandidates: place.isSaved ? saved : nil, open: open)
            .environment(\.palette, palette.raised)
        }
      }
      .task(id: retry) {
        await subscribe("saved") {
          for try await rows in backend.savedMapPlaces() {
            try Task.checkCancellation()
            if saved == nil { starterReel = SampleReel.starter(for: backend.userID) }
            saved = rows
          }
        }
      }
      .task(id: LibraryRequest(reel: saved?.isEmpty == true ? starterReel?.id : nil, retry: retry)) {
        libraryFailed = false
        libraryLinks = nil
        guard saved?.isEmpty == true, starterReel != nil else { return }
        do {
          for try await page in backend.libraryPage(after: nil, live: true) {
            try Task.checkCancellation()
            libraryLinks = page.isDone ? page.page.map(\.url) : nil
          }
        } catch {
          if !Task.isCancelled {
            libraryLinks = nil
            libraryFailed = true
          }
        }
      }
      .task(id: retry) {
        await subscribe("visits") {
          for try await rows in backend.query("placeVisits:listVisits", as: [MapVisit].self) {
            try Task.checkCancellation()
            visits = rows
          }
        }
      }
      .task(id: request) {
        await subscribe("discover") {
          for try await page in backend.discover(in: request.area) {
            try Task.checkCancellation()
            discoverResponse = AreaResponse(request: request, places: page.places, complete: page.complete)
          }
        }
      }
      .task(id: search) { await searchCatalog(search) }
  }

  private var locationDenied: Bool {
    location.unavailable && CLLocationManager().authorizationStatus == .denied
  }

  private var unsavedStarter: SampleReel? {
    guard let starterReel, let libraryLinks, !StarterCity.isSaved(starterReel.url, among: libraryLinks) else { return nil }
    return starterReel
  }

  private func selectPlace(_ place: MapPlace) {
    guard backend.userID != nil else { return }
    cancelCameraRequests()
    pinSheet = nil
    selectedLabelID = place.id
  }

  private func openPlace(_ place: MapPlace) {
    guard backend.userID != nil else { return }
    cancelCameraRequests()
    captureOpened(place)
    selectedLabelID = place.id
    pinSheet = .place(place)
  }

  private func show(_ request: MapFocus) {
    focus = nil
    guard backend.userID != nil else { return }
    location.cancel()
    let target = request.target(in: saved ?? [])
    defer { unsettledFocus = target.matchedEveryPlace ? nil : (request, target) }
    switch target {
    case let .pin(label, sheet):
      reveal([label], framing: [sheet])
      selectedLabelID = label
      pinSheet = .place(sheet)
      Analytics.capture("map_focus_shown", ["exact": true])
    case let .area(place):
      moveCamera(.overview([place]))
      selectedLabelID = nil
      pinSheet = nil
      Analytics.capture("map_focus_shown", ["exact": false])
    case let .overview(labels, places):
      if let itemID = request.overviewItemID { thisSave = itemID }
      scopedReview = request.overviewItemID == nil ? nil : request
      reveal(labels, framing: places, scope: request.scope(in: saved ?? []))
      pinSheet = nil
      Analytics.capture("map_focus_shown", ["exact": labels.count == places.count, "overview": true])
    }
  }

  private func reveal(_ labels: [String], framing places: [MapPlace], scope: MapScope? = nil) {
    var lifted = scope.map { filters.showing(labels, in: $0, saved: saved ?? [], visits: visits) }
      ?? filters.showing(labels, saved: saved ?? [], visits: visits)
    if searching || lifted.search != filters.search {
      lifted.search = ""
      catalogGeneration = UUID()
      searching = false
      focusedSearch = false
    }
    applyFilters(lifted)
    moveCamera(.overview(places))
    selectedLabelID = nil
  }

  private func captureOpened(_ place: MapPlace) {
    Analytics.capture("map_place_opened", ["card": true, "source": place.isSaved ? "own" : "discover"])
  }

  private func mapHeader(_ scene: MapScene, personalPlaces: [MapPlace], overviewPlaces: [MapPlace],
    palette: HomeChromePalette) -> some View {
    let city = viewport?.city(among: personalPlaces)
    return VStack(spacing: 6) {
      HomeHeader(palette: palette, open: open) {
        if let city {
          let count = personalPlaces.count { $0.city?.caseInsensitiveCompare(city) == .orderedSame }
          cityControl(city, count: count, overviewPlaces: overviewPlaces, palette: palette)
        } else {
          HomeHeaderTitle(title: copy("navigation.map"), subtitle: nil, font: .title.bold(), palette: palette)
        }
      } extra: {
        roundButton("magnifyingglass", label: copy("map.searchPlaceholder"), palette: palette, shape: HomeHeaderShape()) {
          pinSheet = nil
          dropFocus()
          searching = true
          resultsOpen = true
        }
      }
      .background {
        Rectangle()
          .fill(.thinMaterial)
          .mask {
            LinearGradient(colors: [.black, .black, .black, .clear], startPoint: .top, endPoint: .bottom)
          }
          .padding(.horizontal, -ShelvrStyle.Space.screen)
          .padding(.bottom, -ShelvrStyle.Space.focus)
          .ignoresSafeArea(edges: .top)
          .allowsHitTesting(false)
      }
      filterStrip(scene, palette: palette).padding(.horizontal, -20)
    }
    .padding(.horizontal, 20)
    .foregroundStyle(palette.foreground)
    .buttonStyle(HomeChromePressStyle())
  }

  @ViewBuilder
  private func cityControl(_ city: String, count: Int, overviewPlaces: [MapPlace], palette: HomeChromePalette) -> some View {
    if overviewPlaces.contains(where: { place in
      guard let other = place.city, !other.isEmpty else { return false }
      return other.caseInsensitiveCompare(city) != .orderedSame
    }) {
      Menu {
        Button { openCity(city) } label: { Label(city, systemImage: "building.2") }
        Button {
          location.cancel()
          dropFocus()
          moveCamera(.overview(overviewPlaces))
        } label: {
          Label(copy("map.showAllCities"), systemImage: "map")
        }
      } label: {
        cityTitle(city, count: count, palette: palette, showsMenu: true)
      }
    } else {
      Button { openCity(city) } label: { cityTitle(city, count: count, palette: palette, showsMenu: false) }
    }
  }

  private func cityTitle(_ city: String, count: Int, palette: HomeChromePalette, showsMenu: Bool) -> some View {
    let countLabel = count > 0 ? copy("passport.placesCount", count: count) : nil
    return HomeHeaderTitle(title: city, subtitle: nil, chevron: showsMenu, font: .title.bold(), palette: palette)
      .accessibilityElement(children: .ignore)
      .accessibilityLabel([city, countLabel].compactMap { $0 }.joined(separator: ", "))
  }

  private func openCity(_ city: String) {
    if let encoded = city.addingPercentEncoding(withAllowedCharacters: .alphanumerics) { open("/city/" + encoded) }
  }

  private func mapFooter(_ scene: MapScene, selected: MapPlace?, complete: Bool?, discoverIsEmpty: Bool,
    palette: HomeChromePalette) -> some View {
    VStack(spacing: ShelvrStyle.Space.row) {
      if !searching {
        locationControls(palette)
        if complete == false, scene.showsDiscover, !errors.contains("discover") {
          Text(copy("map.discoverZoomHint"))
            .font(.footnote.bold())
            .multilineTextAlignment(.center)
            .foregroundStyle(palette.foreground)
            .padding(.horizontal, 12).padding(.vertical, 7)
            .background(palette.frame, in: Capsule())
            .padding(.horizontal, 20)
        } else if scene.filters.scope == .discover, scene.visible.isEmpty, complete == true, errors.isEmpty {
          let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0))
            : AnyLayout(HStackLayout(spacing: 4))
          layout {
            Text(copy("map.discoverEmpty")).padding(.top, typeSize.isAccessibilitySize ? 12 : 0)
            Button(copy("map.scopeAll")) { setScope(.all) }
              .foregroundStyle(palette.primaryText)
              .frame(minHeight: 44)
          }
          .font(.footnote.bold())
          .foregroundStyle(palette.foreground)
          .padding(.horizontal, 16)
          .background(palette.frame, in: RoundedRectangle(cornerRadius: ShelvrStyle.Radius.card, style: .continuous))
          .padding(.horizontal, 20)
        } else if let starterReel = unsavedStarter, saved?.isEmpty == true, scene.filters.went == .all, selected == nil {
          StarterMapCard(reel: starterReel, palette: palette)
        } else if scene.isEmpty, complete == true, discoverIsEmpty, errors.isEmpty {
          VStack(alignment: .leading) {
            Text(copy("map.emptyTitle")).font(.headline.bold())
            Text(copy("map.emptyBody")).font(.subheadline)
            Button(copy("addSheet.howToShare")) { open("/how-to-share") }
              .font(.subheadline.weight(.semibold))
              .foregroundStyle(palette.primaryText)
              .frame(minHeight: 44)
          }
          .foregroundStyle(palette.foreground).padding()
          .frame(maxWidth: .infinity, alignment: .leading)
          .background(palette.frame, in: RoundedRectangle(cornerRadius: 16))
          .padding(.horizontal, 20)
        }
      }
    }
    .padding(.bottom, ShelvrStyle.Space.related)
    .buttonStyle(HomeChromePressStyle())
    .animation(.snappy, value: selected?.id)
  }

  private var showsRetry: Bool { !errors.isEmpty || libraryFailed }

  private func locationControls(_ palette: HomeChromePalette) -> some View {
    HStack(spacing: 12) {
      if showsRetry {
        roundButton("arrow.clockwise", label: copy("common.retry"), palette: palette) {
          retry += 1
          discoverRequest = AreaRequest(area: discoverRequest.area)
        }
      }
      Spacer()
      roundButton("location", label: copy("map.showMyLocation"), palette: palette) {
        dropFocus()
        location.locate()
      }
        .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { locateFrame = $0 }
    }
    .padding(.horizontal, 20)
    .frame(maxWidth: .infinity)
  }

  @ViewBuilder
  private func filterStrip(_ scene: MapScene, palette: HomeChromePalette) -> some View {
    let showClear = filters.kinds.count > 1
    let scrollClear = showClear && typeSize.isAccessibilitySize
    let pinClear = showClear && !scrollClear
    let showsScope = saved?.isEmpty == false
    let hasActions = pinClear || scene.showsWentSwitch || showsScope
    let visitTitled = scene.showsWentSwitch && scene.filters.went != .all && !typeSize.isAccessibilitySize
    if showClear || hasActions || !scene.chips.isEmpty {
      HStack(spacing: 5) {
        ScrollView(.horizontal) {
          HStack(spacing: 5) {
            ForEach(scene.chips, id: \.self) { kind in
              let count = scene.chipCounts[kind, default: 0]
              let title = copy(kind.labelKey)
              let selected = filters.kinds.contains(kind)
              Button {
                var next = filters
                if next.kinds.insert(kind).inserted {
                  Analytics.capture("map_filter_selected", ["kind": kind.rawValue])
                } else { next.kinds.remove(kind) }
                applyFilters(next)
              } label: {
                chipLabel(title, symbol: kind.mapSymbol, selected: selected,
                  palette: palette, color: Color(uiColor: MapPinPalette.color(for: kind)), count: count)
              }
              .accessibilityLabel([title, copy("passport.placesCount", count: count)].joined(separator: ", "))
              .accessibilityAddTraits(selected ? .isSelected : [])
            }
            if scrollClear { clearCategoryButton(palette) }
          }
          .padding(.vertical, 2)
        }
        .contentMargins(.leading, 14, for: .scrollContent)
        .contentMargins(.trailing, hasActions ? 3 : 14, for: .scrollContent)
        .scrollIndicators(.hidden)
        .accessibilityLabel(copy("map.filters"))
        if hasActions {
          HStack(spacing: 5) {
            if pinClear { clearCategoryButton(palette, titled: !visitTitled) }
            if showsScope { scopeMenu(scene.filters.scope, titled: !typeSize.isAccessibilitySize, palette: palette) }
            if scene.showsWentSwitch { visitStatusMenu(scene.filters.went, titled: visitTitled, palette: palette) }
          }
          .padding(.trailing, 14)
        }
      }
    }
  }

  private func searchPanel(_ scene: MapScene, palette: HomeChromePalette, catalogLoading: Bool,
    catalogFailed: Bool, showAttribution: Bool) -> some View {
    let controlHeight = max(44, searchControlHeight)
    return VStack(spacing: 8) {
      HStack(spacing: 8) {
        HStack(spacing: 8) {
          Image(systemName: "magnifyingglass").accessibilityHidden(true)
          TextField(copy("map.searchPlaceholder"), text: Binding(
            get: { filters.search },
            set: { updateSearch($0) }))
            .focused($focusedSearch).submitLabel(.search).autocorrectionDisabled()
            .onSubmit { focusedSearch = false }
            .onChange(of: focusedSearch) { if focusedSearch { resultsOpen = true } }
        }
        .padding(.horizontal, 16).frame(minHeight: controlHeight)
        .background(palette.frame, in: Capsule())
        Button {
          searching = false
          focusedSearch = false
          updateSearch("")
        } label: {
          Text(copy("common.cancel"))
            .padding(.horizontal, 12).frame(minHeight: controlHeight)
            .background(palette.frame, in: Capsule())
            .contentShape(Capsule())
        }
      }
      .frame(minHeight: 50)
      if focusedSearch { filterStrip(scene, palette: palette).padding(.horizontal, -20) }
      retryControl(palette, catalogFailed: catalogFailed)
      if showAttribution, !scene.visible.isEmpty, let url = URL(string: "https://docs.overturemaps.org/attribution/") {
        Link("Overture Maps", destination: url)
          .font(.caption)
          .foregroundStyle(palette.muted)
          .padding(.horizontal, 12)
          .frame(minHeight: 44)
          .background(palette.frame, in: Capsule())
          .frame(maxWidth: .infinity, alignment: .leading)
          .layoutPriority(1)
      }
      if scene.filters.hasSearch && resultsOpen && (!scene.visible.isEmpty || (errors.isEmpty && !catalogFailed)) {
        let results = VStack(alignment: .leading, spacing: 0) {
          ForEach(scene.visible.prefix(5)) { place in
            Button {
              Analytics.capture("map_search_result_opened")
              focusedSearch = false
              resultsOpen = false
              selectPlace(place)
              openPlace(place)
              if !place.isSaved { moveCamera(.overview([place])) }
            } label: {
              HStack(spacing: 8) {
                Image(systemName: place.isSaved ? "bookmark" : "mappin").accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                  Text(place.name).lineLimit(1)
                  if !place.isSaved, let city = place.city {
                    Text(city).font(.caption).foregroundStyle(palette.muted).lineLimit(1)
                  }
                }
              }
              .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
              .contentShape(Rectangle())
            }
          }
          if scene.visible.isEmpty {
            if catalogLoading {
              ProgressView(copy("common.loading")).font(.caption).padding(.vertical, 8)
            } else {
              Text(copy("map.searchNoResults", ["query": filters.search])).font(.caption)
                .padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
            }
          }
        }
        ViewThatFits(in: .vertical) {
          results
          ScrollView { results }.scrollBounceBehavior(.basedOnSize)
        }
        .padding(.horizontal, 16).padding(.vertical, 6)
        .background(palette.frame, in: RoundedRectangle(cornerRadius: 16))
        .overlay { RoundedRectangle(cornerRadius: 16).strokeBorder(palette.stroke) }
        .shadow(color: palette.shadow.opacity(0.12), radius: 4, y: 2)
      }
    }
    .font(.body)
    .foregroundStyle(palette.foreground)
    .buttonStyle(HomeChromePressStyle())
    .padding(.horizontal, 20)
    .keepsOffWindowTop(16)
    .onChange(of: filters) { resultsOpen = true }
    .task { focusedSearch = true }
  }

  @ViewBuilder
  private func retryControl(_ palette: HomeChromePalette, catalogFailed: Bool = false) -> some View {
    if !errors.isEmpty || catalogFailed {
      Button(copy("common.retry")) {
        retry += 1
        discoverRequest = AreaRequest(area: discoverRequest.area)
      }
        .padding(.horizontal, 12).frame(minHeight: 44)
        .background(palette.frame, in: Capsule())
    }
  }

  private func roundButton(_ symbol: String, label: String, palette: HomeChromePalette,
    shape: some Shape = Circle(), action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Image(systemName: symbol).font(.system(size: 17, weight: .medium))
        .foregroundStyle(palette.foreground)
        .frame(width: ShelvrStyle.hitTarget, height: ShelvrStyle.hitTarget).mapChrome(shape, palette: palette)
        .contentShape(Rectangle())
    }.accessibilityLabel(label)
  }

  private func visitStatusMenu(_ scope: WentFilter, titled: Bool, palette: HomeChromePalette) -> some View {
    let (title, symbol) = switch scope {
    case .all: (copy("map.filterAll"), "bookmark")
    case .want: (copy("passport.wantToGo"), "bookmark.fill")
    case .went: (copy("passport.wentNoDate"), "checkmark.circle.fill")
    }
    let chip = chipLabel(titled ? title : nil, symbol: symbol, selected: scope != .all, palette: palette, tapHeight: false)
    return chip.accessibilityHidden(true).overlay {
      Menu {
        Button { setWentFilter(.all) } label: {
          Label(copy("map.filterAll"), systemImage: scope == .all ? "checkmark" : "map")
        }
        Button { setWentFilter(.want) } label: {
          Label(copy("passport.wantToGo"), systemImage: scope == .want ? "checkmark" : "bookmark")
        }
        Button { setWentFilter(.went) } label: {
          Label(copy("passport.wentNoDate"), systemImage: scope == .went ? "checkmark" : "checkmark.circle")
        }
      } label: {
        Color.clear.contentShape(Rectangle())
      }
      .padding(.vertical, -7)
      .accessibilityLabel(copy("map.visitStatus"))
      .accessibilityValue(title)
    }
    .frame(minHeight: 44)
  }

  private func scopeMenu(_ scope: MapScope, titled: Bool, palette: HomeChromePalette) -> some View {
    let savedPlaces = thisSave.map { id in (saved ?? []).count { $0.source == .saved(itemID: id) } } ?? 0
    let (title, symbol): (String, String) = switch scope {
    case .all: (copy("map.scopeAll"), "map")
    case .mine: (copy("map.scopeMine"), "bookmark.fill")
    case .discover: (copy("map.scopeDiscover"), "sparkles")
    case .save: (copy("map.scopeThisSave"), "mappin.and.ellipse")
    }
    let count = if case .save = scope { savedPlaces } else { nil as Int? }
    let chip = chipLabel(titled && scope != .all ? title : nil, symbol: symbol, selected: scope != .all, palette: palette,
      count: count, tapHeight: false)
    return chip.accessibilityHidden(true).overlay {
      Menu {
        Button { setScope(.all) } label: {
          Label(copy("map.scopeAll"), systemImage: scope == .all ? "checkmark" : "map")
        }
        if let thisSave, savedPlaces > 0 {
          Button { setScope(.save(thisSave)) } label: {
            Label(copy("map.scopeThisSave"), systemImage: scope == .save(thisSave) ? "checkmark" : "mappin.and.ellipse")
          }
        }
        Button { setScope(.mine) } label: {
          Label(copy("map.scopeMine"), systemImage: scope == .mine ? "checkmark" : "bookmark")
        }
        Button { setScope(.discover) } label: {
          Label(copy("map.scopeDiscover"), systemImage: scope == .discover ? "checkmark" : "sparkles")
        }
      } label: {
        Color.clear.contentShape(Rectangle())
      }
      .padding(.vertical, -7)
      .accessibilityLabel(copy("map.scope"))
      .accessibilityValue(count.map { [title, copy("passport.placesCount", count: $0)].joined(separator: ", ") } ?? title)
    }
    .frame(minHeight: 44)
  }

  private func setScope(_ scope: MapScope) {
    let next = filters.scoped(scope)
    let name = switch scope {
    case .all: "all"
    case .mine: "mine"
    case .discover: "discover"
    case .save: "save"
    }
    Analytics.capture("map_scope_selected", ["scope": name])
    scopedReview = nil
    applyFilters(next)
  }

  private func clearCategoryFilters() {
    var next = filters
    next.kinds = []
    applyFilters(next)
  }

  private func clearCategoryButton(_ palette: HomeChromePalette, titled: Bool = true) -> some View {
    let title = copy("map.clearCategoryFilters")
    return Button(action: clearCategoryFilters) {
      chipLabel(titled ? title : nil, symbol: "xmark", selected: false, palette: palette)
    }
    .accessibilityLabel(title)
  }

  private func setWentFilter(_ value: WentFilter) {
    var next = filters
    next.went = value
    applyFilters(next)
  }

  private func cancelCameraRequests() {
    location.cancel()
    cameraCommand?.cancel()
    dropFocus()
  }

  private func dropFocus() {
    unsettledFocus = nil
    focus = nil
  }

  private func moveCamera(_ action: MapCameraCommand.Action, refitWhenCatalogArrives: Bool = false) {
    cameraCommand?.cancel()
    cameraCommand = .init(action: action, refitWhenCatalogArrives: refitWhenCatalogArrives)
  }

  private func updateSearch(_ text: String) {
    guard filters.search != text else { return }
    catalogGeneration = UUID()
    var next = filters
    next.search = text
    applyFilters(next)
  }

  private func applyFilters(_ next: MapFilters) {
    guard filters != next else { return }
    location.cancel()
    dropFocus()
    filters = next
    selectedLabelID = nil
    let request = catalogRequest
    moveCamera(.fitFilteredPlaces, refitWhenCatalogArrives: request != nil && catalogResponse?.request != request)
  }

  private func chipLabel(_ title: String?, symbol: String, selected: Bool, palette: HomeChromePalette,
    color: Color? = nil, count: Int? = nil, tapHeight: Bool = true) -> some View {
    let glyph = color.map { scheme == .dark ? $0.mix(with: palette.foreground, by: 0.55) : $0 }
    return HStack(spacing: 4) {
      Image(systemName: symbol)
        .font(.system(size: 15, weight: .medium))
        .foregroundStyle(glyph ?? palette.foreground)
        .frame(width: 18)
        .accessibilityHidden(true)
      if let title {
        Text(title).font(.footnote.bold())
          .fixedSize(horizontal: true, vertical: false)
      }
      if let count {
        Text(count.formatted()).font(.caption.bold()).monospacedDigit().foregroundStyle(palette.foreground.opacity(0.85))
      }
    }
    .foregroundStyle(palette.foreground)
    .padding(.horizontal, 8).padding(.vertical, 4)
    .frame(minHeight: 30)
    .mapChrome(Capsule(), palette: palette, selected: selected)
    .overlay {
      if selected { Capsule().strokeBorder(palette.primaryText, lineWidth: 1.25) }
    }
    .frame(minHeight: tapHeight ? 44 : nil).contentShape(Rectangle())
  }

  private func updateDiscoverArea(_ area: DiscoverBox) {
    guard area != discoverRequest.area else { return }
    discoverRequest = AreaRequest(area: area)
  }

  private struct LibraryRequest: Equatable {
    let reel: String?
    let retry: Int
  }

  private struct AreaRequest: Equatable {
    let area: DiscoverBox
    let generation = UUID()
  }

  private struct AreaResponse {
    let request: AreaRequest
    let places: [MapPlace]
    let complete: Bool
  }

  private struct CatalogRequest: Equatable {
    let text: String
    let generation: UUID
    let session: UUID
    let retry: Int
  }

  private struct CatalogResponse {
    let request: CatalogRequest
    let results: Backend.CatalogPlaces
  }

  private var catalogRequest: CatalogRequest? {
    let text = filters.search.trimmingCharacters(in: .whitespacesAndNewlines)
    guard searching, !text.isEmpty, filters.effective(saved: saved, visits: visits).showsDiscover else { return nil }
    return CatalogRequest(text: text, generation: catalogGeneration, session: backend.sessionGeneration, retry: retry)
  }

  private func searchCatalog(_ request: CatalogRequest?) async {
    guard let request else { return }
    do {
      try await Task.sleep(for: .milliseconds(250))
      for try await results in backend.catalogPlaces(matching: request.text) {
        try Task.checkCancellation()
        guard request == catalogRequest else { return }
        catalogResponse = CatalogResponse(request: request, results: results)
        failedCatalogRequest = nil
        if cameraCommand?.takeCatalogRefit() == true { moveCamera(.fitFilteredPlaces) }
      }
    } catch {
      if !Task.isCancelled, request == catalogRequest { failedCatalogRequest = request }
    }
  }

  private func subscribe(_ key: String, _ update: () async throws -> Void) async {
    errors.remove(key)
    do { try await update() }
    catch { if !Task.isCancelled { errors.insert(key) } }
  }
}

extension MapPlace {
  var coordinate: CLLocationCoordinate2D { .init(latitude: lat, longitude: lng) }
}

extension View {
  @ViewBuilder
  func mapChrome(_ shape: some Shape, palette: HomeChromePalette, selected: Bool = false) -> some View {
    if #available(iOS 26, *) {
      glassEffect(.regular.tint(selected ? palette.honey.opacity(0.35) : nil).interactive(), in: shape)
    } else {
      background {
        shape.fill(palette.frame)
        if selected { shape.fill(palette.honey.opacity(0.24)) }
      }
        .overlay { if !selected { shape.stroke(palette.stroke) } }
        .shadow(color: palette.shadow.opacity(0.20), radius: 3, y: 2)
    }
  }
}
