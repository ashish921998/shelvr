import MapKit
import ShelvrKit
import SwiftUI

struct SignedInView: View {
  @Environment(Backend.self) private var backend
  @State private var access = PlanAccess()
  @State private var support = SupportConversation()
  @Binding var pendingLink: AppLink?
  @Environment(InviteEntry.self) private var invites
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.dynamicTypeSize) private var toolbarTextSize
  @ScaledMetric(relativeTo: .caption2) private var preferredActionWidth: CGFloat = 76
  @State private var tab = HomeTab.map
  @State private var mapSearchFocused = false
  @State private var mapCity: String?
  @State private var mapFocus: MapFocus?
  @State private var searchRequestID = UUID()
  @State private var recentSearches = RecentSearches()
  @State private var librarySearchSeed: LibrarySearchView.SearchSeed?
  @State private var billing: BillingDestination?
  @State private var path: [AppLink] = []
  @State private var stampMessage: String?
  @State private var savedLink: AppLink?
  @State private var parkedShares: [AppLink] = []
  @State private var returnedTo: [AppLink]?
  @State private var returnedTab: HomeTab?
  @Environment(\.scenePhase) private var scenePhase
  @State private var inspected: MapPlace?
  @State private var homeBarHeight: CGFloat = 0
  @State private var returnedFromSave = false
  @State private var cancelSurveyShowing = false

  private var homeViews: some View {
    TabView(selection: $tab) {
      Tab(value: HomeTab.map) {
        SavedPlacesMap(open: open, cityInView: $mapCity, focus: $mapFocus, inspected: $inspected, barHeight: homeBarHeight, searchFocusChanged: { mapSearchFocused = $0 })
          .safeAreaInset(edge: .bottom) { homeBarSlot }
          .toolbar(.hidden, for: .tabBar)
      }
      Tab(value: HomeTab.explore) {
        ExploreView(savedLink: $savedLink, bannerHeld: !parkedShares.isEmpty)
          .safeAreaInset(edge: .top, spacing: 0) {
            HomeHeader(palette: palette, open: open) {
              Text(copy("navigation.library")).displayFont(.largeTitle)
                .lineLimit(1).minimumScaleFactor(0.65)
                .accessibilityAddTraits(.isHeader)
            } extra: {
              NavigationLink(value: AppLink.librarySearch) {
                Image(systemName: "magnifyingglass").font(.headline)
                  .dynamicTypeSize(...DynamicTypeSize.large)
                  .frame(width: ShelvrStyle.hitTarget, height: ShelvrStyle.hitTarget)
                  .background(palette.frame, in: HomeHeaderShape())
                  .contentShape(Rectangle())
              }
              .accessibilityLabel(copy("search.placeholder"))
              .accessibilityIdentifier("library-search")
            }
            .padding(.horizontal, ShelvrStyle.Space.screen)
            .padding(.bottom, ShelvrStyle.Space.related)
            .background(palette.background.ignoresSafeArea(edges: .top))
          }
          .safeAreaInset(edge: .bottom) { homeBarSlot }
          .toolbar(.hidden, for: .tabBar)
      }
    }
    .ignoresSafeArea(.container, edges: .top)
  }

  private var showHomeActions: Bool {
    return !access.loading && !access.locked && path.isEmpty && !(tab == .map && mapSearchFocused)
  }

  private var reviewPromptReady: Bool {
    returnedFromSave && parkedShares.isEmpty && path.isEmpty && billing == nil && !access.loading && !access.locked
      && !mapSearchFocused && !cancelSurveyShowing
  }

  private var homeBarSlot: some View {
    ZStack {
      if showHomeActions { homeBar.transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity)) }
    }
    .animation(.snappy(duration: 0.3), value: showHomeActions)
    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { homeBarHeight = $0 }
  }

  private func homeAction(_ key: String, symbol: String, highlighted: Bool = false, action: @escaping () -> Void) -> some View {
    let title = copy(key)
    let icon = Image(systemName: symbol)
      .contentTransition(.symbolEffect(.replace.downUp))
    return Button(action: action) {
      Group {
        if !toolbarTextSize.isAccessibilitySize {
          VStack(spacing: 3) {
            Group {
              if highlighted { addBadge(size: 30) }
              else { icon.font(.title3.weight(.semibold)) }
            }
            .dynamicTypeSize(...DynamicTypeSize.xLarge).frame(height: 30)
            Text(title).font(.caption.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.8)
              .id(title).transition(.blurReplace)
          }
        } else if highlighted {
          addBadge(size: 40)
        } else {
          Text(title).font(.headline).lineLimit(1).minimumScaleFactor(0.45)
            .id(title).transition(.blurReplace)
        }
      }
      .frame(width: min(96, max(76, preferredActionWidth)), height: 48)
      .contentShape(Rectangle())
    }
    .buttonStyle(HomeBarPressStyle())
    .accessibilityLabel(title)
    .accessibilityShowsLargeContentViewer { Label(title, systemImage: symbol) }
  }

  private var homeBar: some View {
    let row = HStack(spacing: 4) {
      homeAction(tab == .map ? "navigation.library" : "navigation.map",
        symbol: tab == .map ? "books.vertical.fill" : "map.fill") {
        tab = tab == .map ? .explore : .map
      }
      homeAction("common.add", symbol: "plus", highlighted: true) { open("/add-spots") }
      homeAction("plan.goOut", symbol: "figure.walk", action: goOut)
    }
    .imageScale(.large)
    .padding(.horizontal, 14).padding(.vertical, 6)
    .foregroundStyle(.primary)
    .animation(.snappy(duration: 0.3), value: tab)
    .sensoryFeedback(.selection, trigger: tab)
    return Group {
      if #available(iOS 26, *) { row.glassEffect(.regular.interactive(), in: Capsule()) }
      else { row.background(.regularMaterial, in: Capsule()) }
    }
  }

  private func addBadge(size: CGFloat) -> some View {
    Image(systemName: "plus")
      .font(size > 30 ? .title3.bold() : .subheadline.bold())
      .dynamicTypeSize(...DynamicTypeSize.large)
      .foregroundStyle(palette.onHoney)
      .frame(width: size, height: size)
      .background(palette.honey, in: Circle())
  }

  private func goOut() {
    librarySearchSeed = nil
    setPath(path + [.goOut(inView: mapCity, inspected: tab == .map ? inspected : nil)])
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
        if let banner = savedLink ?? parkedShares.first, path.isEmpty, !access.loading, !access.locked {
          LinkSavedBanner {
            clearBanner()
            setPath([banner])
          } dismiss: {
            clearBanner()
          }
          .padding(.horizontal, 20)
          .padding(.bottom, (tab == .map ? 100 : 12) + homeBarHeight)
          .id(banner)
        }
      }
      .navigationTitle(copy(tab.titleKey))
      .toolbarTitleDisplayMode(.inlineLarge)
      .toolbar(!access.loading && !access.locked ? .hidden : .visible, for: .navigationBar)
      .toolbar {
        ToolbarItem(placement: .topBarTrailing) {
          Button { open("/profile") } label: {
            Label(copy("navigation.profile"), systemImage: "person.crop.circle")
          }
        }
      }
      .navigationDestination(for: AppLink.self) { link in
        Group {
        if access.loading && PlanRoutes.needsLoadedPlan(link) { loadingPlan }
        else if access.checkingPro && PlanRoutes.proPlacement(link) != nil { loadingPlan }
        else if !access.pro, let placement = PlanRoutes.proPlacement(link) { ProActionGateView(placement: placement).id(link) }
        else if access.locked && !PlanRoutes.allowedWithoutPersonalAccess(link) { PlanGateView() }
        else { switch link.path.first {
        case "settings": AccountSettingsView()
        case "profile": AccountView().navigationTitle(copy("navigation.profile"))
        case "support": SupportChatView()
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
            guard path.last == link, let spots = AppLink("/spots/" + id) else { return }
            path = [spots]
          }
        case "library-search":
          LibrarySearchView(seed: access.pro ? $librarySearchSeed : .constant(nil), history: $recentSearches)
            .id(searchRequestID)
            .navigationTitle(copy("navigation.search"))
        case "saves": LibraryView(screen: .saves)
        case "review-saves": LibraryView(screen: .review)
        case "spots" where link.path.count == 2:
          SaveSpotRevealView(id: link.path[1]) { city in
            guard path.last == link else { return }
            tab = .map
            path = city.map { [.city($0)] } ?? []
          } fix: {
            guard path.last == link, let edit = AppLink("/edit-save-places?itemId=" + link.path[1]) else { return }
            path.append(edit)
          } showMap: { focus in
            guard path.last == link else { return }
            tab = .map
            path = []
            mapFocus = focus
          } skip: { reason in
            guard path.last == link else { return }
            if link.query.contains(where: { $0.name == "source" && $0.value == "share" }) { path = []; return }
            switch reason {
            case "timeout", "read_failed": path = []; savedLink = .item(link.path[1])
            case "missing": path = []
            default: path = [.item(link.path[1])]
            }
          }.id(link)
        case "city" where link.path.count == 2: CityPageView(city: link.path[1]) { setPath(path + [$0]) }.id(link.path[1])
        case "cities": LibraryCitiesView()
        case "item" where link.path.count == 2: LibraryItemView(id: link.path[1], from: link.query.first { $0.name == "from" }?.value, open: open)
        case "edit-save-places":
          if let id = link.query.first(where: { $0.name == "itemId" })?.value {
            LibraryPlaceEditor(id: id).id(id)
          } else { ShellDestination(link: link) }
        case "date-plan", "go-out", "new-trip":
          if link.path == ["new-trip"], let trip = PlanRoutes.tripSetup(link) {
            TripPlannerFlow(city: trip.city, listID: trip.listID, start: trip.start, include: PlanRoutes.tripInclude(link)) { created in
              guard path.last == link else { return }
              path[path.count - 1] = created
            }.id(link)
          } else if let city = link.query.first(where: { $0.name == "city" })?.value, !city.isEmpty {
            let listID = PlanRoutes.listID(link)
            let date = link.query.first { $0.name == "date" }?.value.flatMap(PlanDay.init)
            if link.path == ["go-out"] {
              GoOutView(city: city, listID: listID, date: date, first: PlanRoutes.firstSpot(link), include: PlanRoutes.tripInclude(link),
                from: "go_out") { next in
                if path.last == link { path[path.count - 1] = next }
              }.id(link)
            } else {
              CityDateView(city: city, listID: listID, selectedDate: date, savedID: PlanRoutes.savedDateID(link),
                firstSpot: PlanRoutes.firstSpot(link)) { setPath(path + [$0]) }
                .id(link)
            }
          } else if let listID = PlanRoutes.listID(link) {
            SocialQuery(query: "sharedLists:getSharedList", arguments: ["listId": listID], type: SharedListDetail?.self) { list in
              PaletteList { ForEach(list?.cities ?? [], id: \.self) { city in
                var route: URLComponents {
                  var parts = URLComponents()
                  parts.path = link.path.first == "new-trip" ? "/new-trip" : "/date-plan"
                  parts.queryItems = [URLQueryItem(name: "city", value: city), URLQueryItem(name: "listId", value: listID)]
                  return parts
                }
                if let target = route.string.flatMap({ AppLink($0) }) { NavigationLink(city, value: target) }
              } }
            }
          } else {
            PlanCityView(trip: link.path.first == "new-trip", goOut: link.path == ["go-out"], date: link.query.first { $0.name == "date" }?.value) { target in
              if link.path == ["go-out"], path.last == link { path[path.count - 1] = target }
            }
          }
        case "trip-plan" where link.path.count == 2: CityTripView(id: link.path[1], sharedOnly: access.restrictsPersonalAccess, open: open).id(link.path[1])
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
        case "calendar":
          CalendarView(palette: palette, city: link.query.first { $0.name == "city" }?.value,
            initialDay: link.query.first { $0.name == "date" }?.value.flatMap(PlanDay.init))
        case "photo": PhotoSaveView()
        case "how-to-share": HowToShareView(open: open)
        case "save-with-siri": SaveInstructions()
        case "plan-gate", "paywall": PlanGateView()
        default: ShellDestination(link: link)
        } }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .scrollContentBackground(.hidden)
        .background(palette.background.ignoresSafeArea())
        .toolbarTitleDisplayMode(.inline)
      }
    }
    .modifier(CancelSurveyCard(home: tab == .explore && path.isEmpty, showing: $cancelSurveyShowing))
    .modifier(TrialReminderObserver(home: tab == .explore && path.isEmpty))
    .modifier(SiriFolderRefresh(entitled: access.pro))
    .modifier(ReviewPromptObserver(ready: reviewPromptReady) { reviewPromptReady })
    .environment(access)
    .environment(support)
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
    .onChange(of: path) { previous, path in
      let fromShare = previous.last?.query.contains { $0.name == "source" && $0.value == "share" } == true
      returnedFromSave = savedLink == nil && !fromShare && ReviewPrompt.returnedFromSave(from: previous, to: path)
      if path.last != .librarySearch { librarySearchSeed = nil }
      if !path.isEmpty { savedLink = nil }
      parkedShares.removeAll { parked in path.contains { $0.path == parked.path } }
    }
    .onChange(of: scenePhase, initial: true) { _, phase in
      if phase == .background {
        returnedTo = nil
        returnedTab = nil
      } else if phase == .active, returnedTo == nil {
        returnedTo = path
        returnedTab = tab
      }
    }
    .onChange(of: backend.userID) {
      savedLink = nil
      parkedShares = []
      returnedTo = nil
      returnedTab = nil
      inspected = nil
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
      librarySearchSeed = LibrarySearchView.SearchSeed(term: term)
    }
    switch link.path {
    case ["map"], ["share"], ["plan-gate"]: tab = .map; path = []
    case ["library-search"]:
      searchRequestID = UUID()
      tab = .explore
      path = [.librarySearch]
    case ["home"]:
      tab = .explore
      path = librarySearchSeed == nil ? [] : [.librarySearch]
    case ["paywall"]: billing = .paywall
    case ["sign-in"]: break
    case _ where SaveSpotReveal.fromShare(link):
      let landed = SaveSpotReveal.arrive(link, over: path, returnedTo: returnedTo, sameTab: returnedTab.map { $0 == tab } ?? true,
        parked: parkedShares)
      parkedShares = landed.parked
      if let open = landed.open { setPath([open]) }
    default: setPath([link])
    }
  }

  private func clearBanner() {
    if savedLink != nil { savedLink = nil } else if !parkedShares.isEmpty { parkedShares.removeFirst() }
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
      tab = link.path == ["map"] ? .map : .explore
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
  let goOut: Bool
  let date: String?
  let singleCity: (AppLink) -> Void
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @State private var cities: [LibraryCity]?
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
          PaletteList { ForEach(cities, id: \.city) { city in
            var url: URLComponents {
              var parts = URLComponents()
              parts.path = trip ? "/new-trip" : goOut ? "/go-out" : "/date-plan"
              parts.queryItems = [URLQueryItem(name: "city", value: city.city)]
              if trip { parts.queryItems?.append(URLQueryItem(name: "mode", value: "generate")) }
              else if let date { parts.queryItems?.append(URLQueryItem(name: "date", value: date)) }
              return parts
            }
            if let link = url.string.flatMap({ AppLink($0) }) {
              NavigationLink(city.city, value: link)
                .task(id: cities.count == 1 ? link : nil) {
                  if cities.count == 1 { singleCity(link) }
                }
            }
          } }
        }
      } else {
        ProgressView()
      }
    }
    .navigationTitle(copy(trip ? "homePlaces.planTrip" : "plan.make"))
    .task(id: attempt) {
      failed = false
      do {
        for try await listed in backend.libraryCities() {
          cities = listed.filter { $0.placeCount != 0 }
        }
      } catch { if !Task.isCancelled { failed = true } }
    }
  }
}
