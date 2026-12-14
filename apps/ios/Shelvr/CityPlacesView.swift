import MapKit
import ShelvrKit
import SwiftUI

struct CityPageView: View {
  let city: String
  let plan: (AppLink) -> Void
  @Environment(Backend.self) private var backend
  @Environment(\.palette) private var palette
  @State private var headerCity: LibraryCity?
  @State private var hasPhoto: Bool?
  @State private var photoSlot: Bool?
  @State private var savesLoaded = false
  @State private var attempt = 0

  var body: some View {
    let photoCity = headerCity.flatMap { LibraryCityPhoto.candidates(for: $0).isEmpty ? nil : $0 }
    let showsPhoto = photoSlot ?? hasPhoto ?? true
    CityPlacesView(city: city, photoCity: photoCity, showsPhoto: showsPhoto, onRetry: { attempt += 1 },
      onOpen: { Analytics.capture("city_opened", ["count": $0]); savesLoaded = true; settleLayout() },
      openPlan: plan, ready: hasPhoto != nil,
      skeleton: SkeletonCityPlaces(palette: palette, showsPhoto: showsPhoto))
    .task(id: attempt) {
      do {
        for try await cities in backend.libraryCities() {
          try Task.checkCancellation()
          headerCity = cities.first { PassportSection.cityKey($0.city) == PassportSection.cityKey(city) }
          hasPhoto = headerCity.map { !LibraryCityPhoto.candidates(for: $0).isEmpty } ?? false
          settleLayout()
        }
      } catch {
        if !Task.isCancelled { headerCity = nil; if hasPhoto == nil { hasPhoto = false }; settleLayout() }
      }
    }
    .task {
      try? await Task.sleep(for: .seconds(1))
      if !Task.isCancelled, hasPhoto == nil { hasPhoto = true; settleLayout() }
    }
  }

  private func settleLayout() {
    if photoSlot == nil, savesLoaded, let hasPhoto { photoSlot = hasPhoto }
  }
}

struct CityPlacesView: View {
  static let heroHeight: CGFloat = 320
  static let previewCount = 6

  let city: String
  let photoCity: LibraryCity?
  let showsPhoto: Bool
  var onRetry: () -> Void = {}
  var onOpen: (_ count: Int) -> Void = { _ in }
  var openPlan: (AppLink) -> Void = { _ in }
  var ready = true
  let skeleton: SkeletonCityPlaces
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var saves: [LibrarySave]?
  @State private var marks: [MapVisit]?
  @State private var visitFailure = false
  @State private var operation = SocialOperation(placement: "mark_visited")
  @State private var attempt = 0
  @State private var failed = false
  @State private var opened = false
  @State private var planning = false
  @State private var selected: CityPlace?
  @State private var showsAll = false
  @State private var barShown = false

  private var hero: Bool { showsPhoto && !failed }
  private var pins: [CityPlace] { saves.map(CityPlace.pins(in:)) ?? [] }

  var body: some View {
    VStack(spacing: 0) {
      if failed { Button(copy("common.retry"), action: retry) }
      else if let saves, ready {
        cityContent(saves)
      } else { skeleton }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .foregroundStyle(palette.foreground)
    .background(palette.background.ignoresSafeArea())
    .buttonStyle(HomeChromePressStyle())
    .navigationTitle(city)
    .toolbarBackground(palette.background, for: .navigationBar)
    .toolbarBackground(hero && !barShown ? .hidden : .visible, for: .navigationBar)
    .toolbar {
      ToolbarItem(placement: .principal) {
        Text(city).font(.headline).lineLimit(1).opacity(barShown || failed || saves == nil || !ready ? 1 : 0)
      }
      if !pins.isEmpty, let card = cityLink("/city-card") {
        ToolbarItem(placement: .topBarTrailing) {
          link(card) { Image(systemName: "square.and.arrow.up") }
            .accessibilityLabel(copy("cityCard.share"))
        }
      }
    }
    .animation(.easeOut(duration: 0.2), value: barShown)
    .socialOperation(operation, failure: copy("errors.tryAgain"), close: copy("common.close"))
    .task(id: attempt) {
      marks = nil
      visitFailure = false
      do {
        for try await next in backend.query("placeVisits:listVisits", as: [MapVisit].self) {
          try Task.checkCancellation()
          marks = next
        }
      } catch { if !Task.isCancelled { visitFailure = true } }
    }
    .task(id: attempt) {
      failed = false
      do {
        for try await saves in backend.citySaves(city) {
          self.saves = saves
          if !opened { opened = true; onOpen(saves.count) }
        }
      } catch { if !Task.isCancelled { failed = true } }
    }
  }

  private func cityContent(_ saves: [LibrarySave]) -> some View {
    let pins = CityPlace.pins(in: saves)
    let went = CityPlace.visited(marks ?? [], among: pins)
    let threshold = hero ? Self.heroHeight - 80 : 40
    return ScrollView {
      VStack(spacing: 0) {
        if hero { heroPhoto }
        LazyVStack(alignment: .leading, spacing: ShelvrStyle.Space.focus) {
          titleBlock(pins: pins, visited: went.count)
          if !pins.isEmpty {
            planRows
            CityVotesView(city: city, pins: pins, palette: palette) { EmptyView() }
            placesSection(pins, saves: saves, went: went)
            mapSection(pins)
          }
          if visitFailure { Button(copy("common.retry"), action: retry) }
          let remaining = CityPlace.remainingSaves(saves, pins: pins)
          if !remaining.isEmpty {
            VStack(spacing: ShelvrStyle.Space.row) {
              ForEach(remaining) { save in
                link(.item(save.id)) { SaveCard(save: save, radius: ShelvrStyle.Radius.card) }
              }
            }
          }
          if saves.isEmpty {
            ContentUnavailableView(copy("cityMap.noPlacesLeft"), systemImage: "mappin.slash",
              description: Text(copy("cityMap.noPlacesLeftBody", ["city": city])))
          }
        }
        .padding(.horizontal, ShelvrStyle.Space.screen)
        .padding(.top, hero ? ShelvrStyle.Space.focus : ShelvrStyle.Space.related)
        .padding(.bottom, ShelvrStyle.Space.row)
        .background {
          if hero {
            UnevenRoundedRectangle(topLeadingRadius: ShelvrStyle.Radius.story, topTrailingRadius: ShelvrStyle.Radius.story,
              style: .continuous).fill(palette.background)
          }
        }
        .padding(.top, hero ? -ShelvrStyle.Radius.story : 0)
      }
    }
    .ignoresSafeArea(.container, edges: hero ? Edge.Set.top : Edge.Set())
    .modifier(HeroScrollEdge(hero: hero))
    .onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y + $0.contentInsets.top > threshold } action: { _, shown in
      barShown = shown
    }
    .safeAreaInset(edge: .bottom, spacing: 0) {
      if !pins.isEmpty { bottomBar(total: pins.count, visited: went.count) }
    }
  }

  private var heroPhoto: some View {
    let height = Self.heroHeight
    return Color.clear.frame(height: height)
      .overlay { if let photoCity { LibraryCityPhoto(city: photoCity) } }
      .background(palette.frame)
      .overlay(alignment: .top) {
        LinearGradient(colors: [.black.opacity(0.35), .clear], startPoint: .top, endPoint: .bottom).frame(height: 140)
      }
      .clipped()
      .visualEffect { content, proxy in
        let pull = max(0, proxy.frame(in: .scrollView).minY)
        return content.scaleEffect(1 + pull / height, anchor: .bottom)
      }
      .accessibilityHidden(true)
  }

  private func titleBlock(pins: [CityPlace], visited: Int) -> some View {
    VStack(alignment: .leading, spacing: ShelvrStyle.Space.related) {
      Text(city).displayFont(.title).lineLimit(typeSize.isAccessibilitySize ? nil : 2).accessibilityAddTraits(.isHeader)
      if !pins.isEmpty { MetaLine(parts: metaParts(total: pins.count, visited: visited)) }
    }
  }

  private var planRows: some View {
    VStack(spacing: 0) {
      Divider().overlay(palette.border)
      Button { planning = true } label: {
        HStack(spacing: ShelvrStyle.Space.row) {
          ClayArtwork(icon: .date, side: ShelvrStyle.tileSide)
          VStack(alignment: .leading, spacing: 2) {
            Text(copy("homePlaces.planDate")).font(.headline)
            Text(copy("homePlaces.planDateHint")).font(.subheadline).foregroundStyle(palette.muted)
          }
          .multilineTextAlignment(.leading)
          .frame(maxWidth: .infinity, alignment: .leading)
          Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(palette.muted)
            .accessibilityHidden(true)
        }
        .padding(.vertical, ShelvrStyle.Space.row)
        .contentShape(Rectangle())
      }
      .accessibilityLabel(copy("homePlaces.planDate"))
      .accessibilityHint(copy("homePlaces.planDateHint"))
      .sheet(isPresented: $planning) {
        PlanWhenView(city: city, listID: nil, from: "city") { next in
          planning = false
          openPlan(next)
        }
      }
      Divider().overlay(palette.border)
    }
  }

  private func placesSection(_ pins: [CityPlace], saves: [LibrarySave], went: Set<CityPlace>) -> some View {
    let shown = showsAll ? pins : Array(pins.prefix(Self.previewCount))
    let columns = typeSize.isAccessibilitySize ? [GridItem(.flexible())]
      : [GridItem(.flexible(), spacing: ShelvrStyle.Space.row), GridItem(.flexible())]
    return VStack(alignment: .leading, spacing: ShelvrStyle.Space.row) {
      HStack(alignment: .firstTextBaseline) {
        Text(copy("cityMap.placesList")).displayFont(.title3).accessibilityAddTraits(.isHeader)
        Spacer()
        if pins.count > shown.count {
          Button { withAnimation(.snappy) { showsAll = true } } label: {
            Text(copy("cityMap.seeMore", count: pins.count - shown.count)).font(.subheadline.bold()).underline()
          }
          .frame(minHeight: ShelvrStyle.hitTarget)
        }
      }
      LazyVGrid(columns: columns, alignment: .leading, spacing: ShelvrStyle.Space.screen) {
        ForEach(shown) { pin in
          placeCard(pin, save: saves.first { $0.id == pin.itemID }, visited: went.contains(pin))
        }
      }
    }
  }

  private func mapSection(_ pins: [CityPlace]) -> some View {
    VStack(alignment: .leading, spacing: ShelvrStyle.Space.row) {
      Text(copy("navigation.map")).displayFont(.title3).accessibilityAddTraits(.isHeader)
      Map(initialPosition: camera(CityPlace.framed(pins)), selection: $selected) {
        ForEach(pins) { pin in
          Marker(pin.name, coordinate: .init(latitude: pin.lat, longitude: pin.lng)).tag(pin)
        }
      }
      .mapStyle(palette.mapStyle)
      .frame(height: 220)
      .clipShape(.rect(cornerRadius: ShelvrStyle.Radius.card, style: .continuous))
      if let selected, pins.contains(selected) {
        NavigationLink(value: AppLink.item(selected.itemID)) {
          HStack(spacing: ShelvrStyle.Space.row) {
            ClayArtwork(icon: .pin, side: 32)
            Text(selected.name).bold()
            Spacer()
            Image(systemName: "chevron.right").foregroundStyle(palette.muted).accessibilityHidden(true)
          }
          .padding(ShelvrStyle.Space.row).pill(palette)
        }
      }
    }
  }

  private func camera(_ pins: [CityPlace]) -> MapCameraPosition {
    let lats = pins.map(\.lat), lngs = pins.map(\.lng)
    guard let south = lats.min(), let north = lats.max(), let west = lngs.min(), let east = lngs.max(), east - west <= 180 else {
      return .automatic
    }
    return .region(MKCoordinateRegion(center: .init(latitude: (south + north) / 2, longitude: (west + east) / 2),
      span: .init(latitudeDelta: max(0.01, (north - south) * 2), longitudeDelta: max(0.01, (east - west) * 2))))
  }

  private func retry() {
    attempt += 1
    onRetry()
  }

  private func metaParts(total: Int, visited: Int) -> [MetaLine.Part] {
    var parts = [MetaLine.Part(icon: .pin, text: copy("cityMap.placesFromSaves", count: total))]
    if marks != nil, !visitFailure {
      parts.append(.init(icon: .system("checkmark.seal"),
        text: copy("cityProgress.visited", count: total, ["visited": visited.formatted()])))
    }
    return parts
  }

  @ViewBuilder private func link<Label: View>(_ link: AppLink, @ViewBuilder label: () -> Label) -> some View {
    NavigationLink(value: link) { label() }
  }

  private func placeCard(_ pin: CityPlace, save: LibrarySave?, visited: Bool) -> some View {
    let only = save?.placePins?.count == 1 ? save : nil
    return link(.item(pin.itemID)) {
      VStack(alignment: .leading, spacing: ShelvrStyle.Space.related) {
        CityPlacePhoto(source: only?.coverURL.map { PlacePhotos.Source.cover($0, pixels: 600) } ?? .lookAround(pin.mapPlace, size: 240), palette: palette)
        VStack(alignment: .leading, spacing: 2) {
          Text(pin.name).font(.subheadline.bold()).lineLimit(typeSize.isAccessibilitySize ? nil : 2)
          let title = only?.name(copy: copy)
          let parts = [categoryLabel(pin.category), title == pin.name ? nil : title].compactMap { $0 }
          if !parts.isEmpty { MetaLine(parts: parts.map { .init(text: $0) }) }
        }
      }
      .multilineTextAlignment(.leading)
      .frame(maxWidth: .infinity, alignment: .leading)
      .contentShape(Rectangle())
    }
    .overlay(alignment: .topTrailing) { visitButton(pin, visited: visited) }
  }

  @ViewBuilder private func visitButton(_ pin: CityPlace, visited: Bool) -> some View {
    if marks != nil, !visitFailure {
      let label = visited ? copy("cityProgress.unmarkVisited", ["name": pin.name]) : copy("passport.stampPlaceLabel", ["name": pin.name])
      Button {
        let next = !visited
        operation.run { try await backend.changeVisit(pin, went: next)
          Analytics.capture("city_place_visited", ["visited": next]) }
      } label: {
        Label(copy(visited ? "passport.stampedTitle" : "passport.stampPlace"),
          systemImage: visited ? "checkmark.seal.fill" : "seal")
          .font(.caption.weight(.bold)).lineLimit(1)
          .padding(.horizontal, 10).padding(.vertical, 6)
          .foregroundStyle(visited ? palette.onHoney : palette.foreground)
          .background {
            if visited { Capsule().fill(palette.honey) } else { Capsule().fill(.regularMaterial) }
          }
          .padding(ShelvrStyle.Space.related)
          .contentShape(Rectangle())
      }
      .buttonStyle(.borderless).disabled(operation.busy)
      .accessibilityLabel(label)
      .accessibilityInputLabels([copy(visited ? "passport.stampedTitle" : "passport.stampPlace"), label])
      .accessibilityAddTraits(visited ? .isSelected : [])
    }
  }

  private func categoryLabel(_ category: String?) -> String? {
    guard let category, let first = category.first else { return nil }
    let key = "placeCategory." + first.lowercased() + category.dropFirst()
    let label = copy(key)
    return label == key ? nil : label
  }

  private func bottomBar(total: Int, visited: Int) -> some View {
    let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: ShelvrStyle.Space.related))
      : AnyLayout(HStackLayout(spacing: ShelvrStyle.Space.row))
    return layout {
      VStack(alignment: .leading, spacing: 2) {
        Text(copy("homePlaces.spotCount", count: total)).font(.headline)
        if marks != nil, !visitFailure {
          Text(copy("cityProgress.visited", count: total, ["visited": visited.formatted()]))
            .font(.caption).foregroundStyle(palette.muted)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .accessibilityElement(children: .combine)
      Button {
        Analytics.capture("city_plan_started", ["kind": "trip", "when": "days", "from": "city"])
        openPlan(.plan(.trip, city: city))
      } label: {
        Label(copy("homePlaces.planTrip"), systemImage: "suitcase.fill")
      }
      .buttonStyle(ShelvrHoneyStyle())
    }
    .padding(.horizontal, ShelvrStyle.Space.screen).padding(.vertical, 10)
    .background(palette.background)
    .overlay(alignment: .top) { Divider().overlay(palette.border) }
  }

  private func cityLink(_ route: String) -> AppLink? {
    var parts = URLComponents()
    parts.path = route
    parts.queryItems = [URLQueryItem(name: "city", value: city)]
    return parts.string.flatMap { AppLink($0) }
  }
}

private struct HeroScrollEdge: ViewModifier {
  let hero: Bool

  func body(content: Content) -> some View {
    if #available(iOS 26.0, *) {
      content.scrollEdgeEffectHidden(hero, for: .top)
    } else {
      content
    }
  }
}

private struct CityPlacePhoto: View {
  let source: PlacePhotos.Source
  let palette: HomeChromePalette
  @State private var image: UIImage?

  var body: some View {
    palette.frame.aspectRatio(1.1, contentMode: .fit)
      .overlay {
        if let image = image ?? PlacePhotos.shared.cached(source) {
          Image(uiImage: image).resizable().scaledToFill()
        } else {
          ClayArtwork(icon: .pin, side: 56)
        }
      }
      .clipShape(.rect(cornerRadius: ShelvrStyle.Radius.card, style: .continuous))
      .accessibilityHidden(true)
      .task(id: source.id) {
        image = PlacePhotos.shared.cached(source)
        let loaded = await PlacePhotos.shared.photo(for: source)
        if !Task.isCancelled { image = loaded }
      }
  }
}
