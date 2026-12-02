import MapKit
import ShelvrKit
import SwiftUI

struct SignedInView: View {
  @Environment(Backend.self) private var backend
  @State private var access = PlanAccess()
  @Binding var pendingLink: AppLink?
  @Environment(InviteEntry.self) private var invites
  @Environment(\.copy) private var copy
  @Environment(\.colorScheme) private var scheme
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @AppStorage("swift.appearance") private var appearance = "system"
  @State private var tab = HomeTab.map
  @State private var mapCity: String?
  @State private var librarySearchSeed: LibraryView.SearchSeed?
  @State private var billing: BillingDestination?
  @State private var path: [AppLink] = []
  @State private var stampMessage: String?
  @State private var savedLink: AppLink?
  @State private var barHeight: CGFloat = 0
  @State private var searchOpen = false
  @State private var mapQuery = ""
  @State private var libraryQuery = ""
  @FocusState private var searchFocused: Bool
  @Namespace private var barSpace

  private enum HomeTab {
    case map, library
  }

  private var homeViews: some View {
    TabView(selection: $tab) {
      Tab(value: HomeTab.map) {
        SavedPlacesMap(open: open, cityInView: $mapCity, barHeight: showHomeActions ? barHeight : 0,
          searchText: mapQuery, searchActive: searchOpen && tab == .map, focusedSearch: $searchFocused)
          .toolbar(.hidden, for: .tabBar)
          .safeAreaInset(edge: .bottom, spacing: 0) { homeBarSlot(.map) }
      }
      Tab(value: HomeTab.library) {
        LibraryView(screen: .home, searchSeed: access.pro ? $librarySearchSeed : .constant(nil), search: $libraryQuery)
          .toolbar(.hidden, for: .tabBar)
          .safeAreaInset(edge: .bottom, spacing: 0) { homeBarSlot(.library) }
      }
    }
  }

  private var showHomeActions: Bool {
    !access.loading && !access.locked && path.isEmpty
  }

  @ViewBuilder private func homeBarSlot(_ owner: HomeTab) -> some View {
    if showHomeActions {
      homeBar(open: searchOpen && tab == owner).padding(.bottom, 4)
        .background {
          if owner == .library {
            let background = HomeChromePalette(scheme, appearance: appearance).background
            LinearGradient(stops: [.init(color: background.opacity(0), location: 0), .init(color: background, location: 0.45)],
              startPoint: .top, endPoint: .bottom)
              .padding(.top, -32)
              .ignoresSafeArea()
          }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { barHeight = $0 }
    }
  }

  private func homeBar(open: Bool) -> some View {
    let palette = HomeChromePalette(scheme, appearance: appearance)
    let searchTitle = copy(tab == .map ? "map.searchPlaceholder" : "search.placeholder")
    return HStack(spacing: 8) {
      if open {
        searchField(searchTitle, palette: palette)
        Button(action: closeSearch) {
          Image(systemName: "xmark")
            .font(.body.weight(.semibold))
            .frame(width: 52, height: 52)
            .contentShape(Circle())
        }
        .foregroundStyle(palette.foreground)
        .accessibilityLabel(copy("common.cancel"))
        .chromeButton(palette, in: Circle())
        .matchedGeometryEffect(id: "action", in: barSpace)
        .transition(.scale.combined(with: .opacity))
      } else {
        tabSwitcher(palette)
        Spacer(minLength: 0)
        Button(action: openSearch) {
          Image(systemName: "magnifyingglass")
            .font(.body.weight(.semibold))
            .frame(width: 52, height: 52)
            .contentShape(Circle())
        }
        .foregroundStyle(palette.foreground)
        .accessibilityLabel(searchTitle)
        .accessibilityShowsLargeContentViewer { Label(searchTitle, systemImage: "magnifyingglass") }
        .chromeButton(palette, in: Circle())
        .transition(.scale.combined(with: .opacity))
        Button(action: goOut) {
          Image(systemName: "figure.walk")
            .font(.title3.weight(.semibold))
            .foregroundStyle(palette.onAccent)
            .frame(width: 52, height: 52)
            .contentShape(Circle())
        }
        .accessibilityLabel(copy("plan.goOut"))
        .accessibilityShowsLargeContentViewer { Label(copy("plan.goOut"), systemImage: "figure.walk") }
        .chromeButton(palette, fill: Color("AccentColor"), in: Circle())
        .matchedGeometryEffect(id: "action", in: barSpace)
        .transition(.scale.combined(with: .opacity))
      }
    }
    .padding(.horizontal, 16)
    .buttonStyle(.plain)
    .dynamicTypeSize(...DynamicTypeSize.xxLarge)
  }

  private func tabSwitcher(_ palette: HomeChromePalette) -> some View {
    ViewThatFits(in: .horizontal) {
      tabPill(palette) { _ in true }
      tabPill(palette) { $0 == tab }
      tabPill(palette) { _ in false }
    }
    .layoutPriority(1)
    .matchedGeometryEffect(id: "dock", in: barSpace)
  }

  private func tabPill(_ palette: HomeChromePalette, labelled: (HomeTab) -> Bool) -> some View {
    HStack(spacing: 0) {
      tabButton(.map, key: "navigation.map", symbol: "map", labelled: labelled(.map), palette: palette)
      tabButton(.library, key: "navigation.library", symbol: "bookmark", labelled: labelled(.library), palette: palette)
    }
    .padding(4)
    .chromeButton(palette, in: Capsule())
  }

  private func searchField(_ title: String, palette: HomeChromePalette) -> some View {
    let query = tab == .map ? $mapQuery : $libraryQuery
    return HStack(spacing: 0) {
      Image(systemName: "magnifyingglass")
        .font(.body.weight(.medium))
        .frame(width: 44, height: 44)
        .accessibilityHidden(true)
      TextField(title, text: query)
        .focused($searchFocused)
        .textInputAutocapitalization(.never).autocorrectionDisabled().submitLabel(.search)
        .onSubmit { searchFocused = false }
      if !query.wrappedValue.isEmpty {
        Button { query.wrappedValue = "" } label: {
          Image(systemName: "xmark.circle.fill")
            .foregroundStyle(palette.muted)
            .frame(width: 44, height: 44)
        }
        .accessibilityLabel(copy("search.clear"))
      }
    }
    .font(.body)
    .foregroundStyle(palette.foreground)
    .padding(4)
    .frame(maxWidth: .infinity)
    .chromeButton(palette, in: Capsule())
    .matchedGeometryEffect(id: "dock", in: barSpace)
  }


  private var searchMotion: Animation {
    reduceMotion ? .easeInOut(duration: 0.2) : .spring(duration: 0.42, bounce: 0.22)
  }

  private var activeQuery: String { tab == .map ? mapQuery : libraryQuery }

  private func openSearch() {
    if !searchOpen { withAnimation(searchMotion) { searchOpen = true } }
    Task { searchFocused = true }
  }

  private func closeSearch() {
    searchFocused = false
    if tab == .map { mapQuery = "" } else { libraryQuery = "" }
    withAnimation(searchMotion) { searchOpen = false }
  }

  private func tabButton(
    _ value: HomeTab, key: String, symbol: String, labelled: Bool, palette: HomeChromePalette
  ) -> some View {
    let selected = tab == value
    return Button { tab = value } label: {
      HStack(spacing: 6) {
        Image(systemName: selected ? symbol + ".fill" : symbol)
        if labelled { Text(copy(key)).lineLimit(1).fixedSize() }
      }
      .font(.subheadline.weight(.semibold))
      .foregroundStyle(selected ? palette.onInk : palette.foreground)
      .padding(.horizontal, 14)
      .frame(minWidth: labelled ? 96 : 52, minHeight: 44)
      .background(selected ? palette.ink : .clear, in: Capsule())
      .contentShape(Capsule())
    }
    .accessibilityLabel(copy(key))
    .accessibilityAddTraits(selected ? .isSelected : [])
    .accessibilityShowsLargeContentViewer { Label(copy(key), systemImage: symbol) }
  }

  private func goOut() {
    var route = URLComponents()
    route.path = "/go-out"
    if tab == .map, let mapCity {
      route.queryItems = [URLQueryItem(name: "city", value: mapCity)]
    }
    if let url = route.string { open(url) }
  }

  private var readyPersonalRequest: UUID? {
    guard !invites.holdsNavigation, pendingLink == nil else { return nil }
    return SiriNavigation.shared.pendingPersonal
  }

  var body: some View {
    NavigationStack(path: Binding(get: { path }, set: { next in setPath(next) })) {
      Group {
        if access.loading { loadingPlan }
        else if access.locked { PlanGateView() }
        else { homeViews }
      }
      .overlay(alignment: .bottom) {
        if let savedLink, path.isEmpty, !access.loading, !access.locked {
          LinkSavedBanner {
            self.savedLink = nil
            setPath([savedLink])
          } dismiss: {
            self.savedLink = nil
          }
          .padding(.horizontal, 20)
          .padding(.bottom, (tab == .map ? 100 : 12) + (showHomeActions ? barHeight : 0))
        }
      }
      .navigationTitle(copy(tab == .map ? "navigation.map" : "navigation.library"))
      .toolbar(!access.loading && !access.locked && tab == .map ? .hidden : .visible, for: .navigationBar)
      .toolbar {
        ToolbarItem(placement: .topBarTrailing) {
          Button { open("/add-spots") } label: { Label(copy("common.add"), systemImage: "plus") }
        }
        ToolbarItem(placement: .topBarTrailing) {
          Button { open("/profile") } label: {
            Label(copy("navigation.profile"), systemImage: "person.crop.circle")
          }
        }
      }
      .navigationDestination(for: AppLink.self) { link in
        if access.loading && PlanRoutes.needsLoadedPlan(link) { loadingPlan }
        else if !access.pro, let placement = PlanRoutes.proPlacement(link) { ProActionGateView(placement: placement).id(link) }
        else if access.locked && !PlanRoutes.allowedWithoutPersonalAccess(link) { PlanGateView() }
        else { switch link.path.first {
        case "settings": AccountSettingsView()
        case "profile": AccountView().navigationTitle(copy("navigation.profile"))
        case "add-spots": AddSpotsView(open: open)
        case "passport-story": PassportStoryView()
        case "trips": TripsTabView()
        case "shared-trip-links": ActiveTripLinksView()
        case "shared-lists", "collections": SharedListsView(collections: link.path.first == "collections")
        case "new-shared-list":
          CreateListView { id in
            guard path.last == link, let target = AppLink("/shared-list/" + id) else { return }
            path.removeLast()
            path.append(target)
          }
        case "shared-list" where link.path.count == 2:
          SharedListView(id: link.path[1], joined: link.query.contains { $0.name == "joined" && $0.value == "1" }).id(link)
        case "list-invite" where link.path.count == 2:
          JoinListView(token: link.path[1]) { route in
            if path.last == link, let target = AppLink(route) { path = [target] }
          }
        case "passport-invite" where link.path.count == 2: FriendPassportView(token: link.path[1], compareInitially: link.query.contains { $0.name == "compare" && $0.value == "1" }).id(link)
        case "already-been", "next-to-stamp":
          StampPlacesView(city: link.path.first == "next-to-stamp" ? link.query.first { $0.name == "city" }?.value ?? "" : nil) { message in
            guard path.last == link, let passport = AppLink("/passport") else { return }
            if let index = path.lastIndex(of: passport) { path = Array(path.prefix(index + 1)) }
            else { path = [passport] }
            stampMessage = message
          }.id(link)
        case "city-stamps":
          SocialQuery(query: "cityStamps:listCityStamps", type: [PassportCityStamp].self) { PassportCityPicker(cities: $0) }
        case "city-card":
          if let city = link.query.first(where: { $0.name == "city" })?.value { CityMapCardView(city: city).id(city) }
          else { LibraryCitiesView() }
        case "add-list-place":
          if let id = PlanRoutes.listID(link) {
            SocialQuery(query: "sharedLists:getSharedList", arguments: ["listId": id], type: SharedListDetail?.self) { list in
              if let list { AddListPlaceView(detail: list, initialCity: link.query.first { $0.name == "city" }?.value) }
              else { ContentUnavailableView(copy("sharedLists.goneTitle"), systemImage: "person.2") }
            }.id(link)
          } else { SharedListsView() }
        case "passport": PassportView(open: open)
        case "passport-card": PassportView(cardCity: link.query.first { $0.name == "city" }?.value)
        case "add":
          PasteLinkView { id in
            guard path.last == link else { return }
            path = []
            savedLink = AppLink("/item/" + id)
          }
        case "saves": LibraryView(screen: .saves)
        case "review-saves": LibraryView(screen: .review)
        case "spots" where link.path.count == 2:
          SaveSpotRevealView(id: link.path[1]) { city in
            guard path.last == link else { return }
            tab = .map
            if let city, let encoded = city.addingPercentEncoding(withAllowedCharacters: .alphanumerics),
              let destination = AppLink("/city/" + encoded) { path = [destination] }
            else { path = [] }
          }.id(link)
        case "city" where link.path.count == 2: CityPlacesView(city: link.path[1]).id(link.path[1])
        case "cities": LibraryCitiesView()
        case "item" where link.path.count == 2: LibraryItemView(id: link.path[1], from: link.query.first { $0.name == "from" }?.value)
        case "edit-save-places":
          if let id = link.query.first(where: { $0.name == "itemId" })?.value {
            LibraryPlaceEditor(id: id).id(id)
          } else { ShellDestination(link: link) }
        case "date-plan", "go-out", "new-trip":
          if link.path == ["new-trip"], !link.query.contains(where: { $0.name == "listId" || ($0.name == "mode" && $0.value == "generate") }) {
            let city = link.query.first(where: { $0.name == "city" })?.value ?? ""
            BlankTripView(city: city) { selectedCity in
              if let next = BlankTrip.generationLink(city: selectedCity) { path.append(next) }
            } created: { result in
              if path.last == link { path[path.count - 1] = result }
            }
          } else if let city = link.query.first(where: { $0.name == "city" })?.value, !city.isEmpty {
            let listID = PlanRoutes.listID(link)
            if link.path.first == "new-trip" {
              NewCityTripView(city: city, listID: listID) { created in
                guard path.last == link else { return }
                path[path.count - 1] = created
              }.id(link)
            } else if link.path == ["go-out"] {
              GoOutView(city: city, listID: listID) { destination in
                var parts = URLComponents()
                parts.path = destination
                parts.queryItems = link.query
                if path.last == link, let next = parts.string.flatMap({ AppLink($0) }) { path[path.count - 1] = next }
              }.id(link)
            } else { CityDateView(city: city, listID: listID).id(link) }
          } else if let listID = PlanRoutes.listID(link) {
            SocialQuery(query: "sharedLists:getSharedList", arguments: ["listId": listID], type: SharedListDetail?.self) { list in
              List(list?.cities ?? [], id: \.self) { city in
                var route: URLComponents {
                  var parts = URLComponents()
                  parts.path = link.path.first == "new-trip" ? "/new-trip" : "/date-plan"
                  parts.queryItems = [URLQueryItem(name: "city", value: city), URLQueryItem(name: "listId", value: listID)]
                  return parts
                }
                if let target = route.string.flatMap({ AppLink($0) }) { NavigationLink(city, value: target) }
              }
            }
          } else {
            PlanCityView(trip: link.path.first == "new-trip") { target in
              if link.path == ["go-out"], path.last == link { path[path.count - 1] = target }
            }
          }
        case "trip-plan" where link.path.count == 2: CityTripView(id: link.path[1], sharedOnly: access.restrictsPersonalAccess).id(link.path[1])
        case "add-trip-stop":
          if let id = link.query.first(where: { $0.name == "tripId" })?.value {
            let day = link.query.first(where: { $0.name == "day" })?.value.flatMap(Int.init) ?? 1
            if access.restrictsPersonalAccess {
              SocialQuery(query: "tripPlannerData:getSharedTripPlan", arguments: ["tripId": id], type: CityTrip?.self) { trip in
                if let trip, trip.listId != nil { AddTripStopView(id: id, initialDay: day, sharedTrip: trip).id(link) }
                else if access.loading { loadingPlan }
                else { PlanGateView() }
              }
            } else { AddTripStopView(id: id, initialDay: day).id(link) }
          } else { ShellDestination(link: link) }
        case "photo": PhotoSaveView()
        case "how-to-share": SaveInstructions(siri: false)
        case "save-with-siri": SaveInstructions(siri: true)
        case "plan-gate", "paywall": PlanGateView()
        default: ShellDestination(link: link)
        } }
      }
    }
    .modifier(CancelSurveyCard(home: tab == .library && path.isEmpty))
    .modifier(TrialReminderObserver(home: tab == .library && path.isEmpty))
    .modifier(SiriFolderRefresh(entitled: access.pro))
    .environment(access)
    .sheet(item: $billing) { BillingSheet(destination: $0, confirmed: { access.retry += 1 }) }
    .task(id: access.retry) { await access.readPlan(backend) }
    .task(id: "\(access.retry):\(access.plan == nil):\(access.pro)") { await access.readAllowance(backend) }
    .task(id: access.plan?.expiresAt) {
      if let expiration = access.plan?.expiresAt, access.pro { await access.expire(at: expiration) }
    }
    .alert(copy("passport.stampedTitle"), isPresented: Binding(get: { stampMessage != nil }, set: { if !$0 { stampMessage = nil } })) {
      Button(copy("common.close")) {}
    } message: { Text(stampMessage ?? "") }
    .onChange(of: readyPersonalRequest, initial: true) { _, request in
      if let request, readyPersonalRequest == request, let link = SiriNavigation.shared.consume(request, owner: backend.userID, session: backend.sessionGeneration) {
        navigate(to: link, fromPersonalIntent: true)
      }
    }
    .onChange(of: access.loading || access.pro) { _, canSeed in
      if !canSeed { librarySearchSeed = nil }
    }
    .onChange(of: path) { _, path in
      if !path.isEmpty {
        librarySearchSeed = nil
        savedLink = nil
      }
    }
    .onChange(of: tab) { _, destination in
      if destination != .library { librarySearchSeed = nil }
      searchFocused = false
      searchOpen = !activeQuery.isEmpty
    }
    .onChange(of: libraryQuery) {
      if tab == .library, !libraryQuery.isEmpty, !searchOpen { searchOpen = true }
    }
    .onChange(of: searchFocused) {
      if !searchFocused, searchOpen, activeQuery.isEmpty { withAnimation(searchMotion) { searchOpen = false } }
    }
    .onChange(of: pendingLink, initial: true) { _, link in
      guard let link else { return }
      pendingLink = nil
      navigate(to: link)
    }
    .onChange(of: invites.destination(account: backend.userID, session: backend.sessionGeneration), initial: true) { _, link in
      let account = backend.userID
      let session = backend.sessionGeneration
      guard let link, invites.destination(account: account, session: session) == link else { return }
      navigate(to: link)
      if let queued = invites.didNavigate(to: link, account: account, session: session), !invites.route(queued) {
        pendingLink = queued
      }
    }
  }

  private func navigate(to link: AppLink, fromPersonalIntent: Bool = false) {
    librarySearchSeed = nil
    if fromPersonalIntent, access.pro || access.loading, link.path == ["home"],
      let term = link.query.first(where: { $0.name == "query" })?.value {
      librarySearchSeed = LibraryView.SearchSeed(term: term)
    }
    switch link.path {
    case ["map"], ["share"], ["plan-gate"]: tab = .map; path = []
    case ["home"]: tab = .library; path = []
    case ["paywall"]: billing = .paywall
    case ["sign-in"]: break
    default: setPath([link])
    }
  }

  @ViewBuilder private var loadingPlan: some View {
    VStack(spacing: 16) {
      if access.failed { Button(copy("common.retry")) { access.retry += 1 } }
      else { ProgressView(copy("pro.checking")) }
      entry("/shared-lists", "sharedLists.title", "person.2")
      entry("/shared-trip-links", "tripShare.manage", "link")
    }
  }

  private func setPath(_ next: [AppLink]) {
    if let link = next.last, link.query.isEmpty, link.path == ["map"] || link.path == ["home"] {
      tab = link.path == ["map"] ? .map : .library
      path = []
    } else {
      path = next
    }
  }

  private func open(_ route: String) {
    librarySearchSeed = nil
    if let link = AppLink(route) { setPath(path + [link]) }
  }

  private func entry(_ route: String, _ title: String, _ symbol: String) -> some View {
    Button { open(route) } label: { Label(copy(title), systemImage: symbol) }
  }
}

private struct ShellDestination: View {
  let link: AppLink
  @Environment(\.copy) private var copy

  var body: some View {
    let titles = ["saves": "homePlaces.allSaves", "cities": "homePlaces.cities",
      "add": "addSheet.pasteLink", "how-to-share": "addSheet.howToShare",
      "save-with-siri": "addSheet.saveWithSiri", "passport": "passport.title",
      "trips": "navigation.trips", "date-plan": "homePlaces.planDate"]
    ContentUnavailableView(copy("common.unavailable"), systemImage: "rectangle.dashed")
      .navigationTitle(titles[link.path.first ?? ""].map { copy($0) } ?? "")
  }
}

private struct PlanCityView: View {
  let trip: Bool
  let singleCity: (AppLink) -> Void
  struct City: Decodable {
    let city: String
    let placeCount: Int?
  }
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @State private var cities: [City]?
  @State private var failed = false
  @State private var attempt = 0

  var body: some View {
    Group {
      if failed {
        Button(copy("common.retry")) { attempt += 1 }
      } else if let cities {
        if cities.isEmpty {
          ContentUnavailableView(copy("plan.emptyTitle"), systemImage: "mappin",
            description: Text(copy("homePlaces.planNeedsPlaces")))
        } else {
          List(cities, id: \.city) { city in
            var url: URLComponents {
              var parts = URLComponents()
              parts.path = trip ? "/new-trip" : "/go-out"
              parts.queryItems = [URLQueryItem(name: "city", value: city.city)]
              if trip { parts.queryItems?.append(URLQueryItem(name: "mode", value: "generate")) }
              return parts
            }
            if let link = url.string.flatMap({ AppLink($0) }) {
              NavigationLink(city.city, value: link)
                .task(id: cities.count == 1 ? link : nil) {
                  if cities.count == 1 { singleCity(link) }
                }
            }
          }
        }
      } else {
        ProgressView()
      }
    }
    .navigationTitle(copy(trip ? "homePlaces.planTrip" : "plan.goOut"))
    .task(id: attempt) {
      failed = false
      do {
        for try await listed in backend.query("items:listCities", as: [City].self) {
          cities = listed.filter { $0.placeCount != 0 }
        }
      } catch { if !Task.isCancelled { failed = true } }
    }
  }
}
