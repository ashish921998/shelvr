import MapKit
import ShelvrInbox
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
  @Environment(\.waitingShares) private var waitingShares
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var tab = HomeTab.map
  @State private var mapSearchFocused = false
  @State private var mapCity: String?
  @State private var goOutLookup = GoOutLookup()
  @State private var mapFocus: MapFocus?
  @State private var searchRequestID = UUID()
  @State private var recentSearches = RecentSearches()
  @State private var librarySearchSeed: LibrarySearchView.SearchSeed?
  @State private var sheet: ShellSheet?
  @State private var path: [AppLink] = []
  @State private var stampMessage: String?
  @State private var savedLink: AppLink?
  @State private var parkedShares: [AppLink] = []
  @State private var returnedTo: [AppLink]?
  @State private var returnedTab: HomeTab?
  @Environment(\.scenePhase) private var scenePhase
  @State private var homeBarHeight: CGFloat = 0
  @State private var returnedFromSave = false
  @State private var cancelSurveyShowing = false

  private var homeViews: some View {
    TabView(selection: $tab) {
      Tab(value: HomeTab.map) {
        SavedPlacesMap(open: open, cityInView: $mapCity, focus: $mapFocus, barHeight: homeBarHeight, searchFocusChanged: { mapSearchFocused = $0 })
          .safeAreaInset(edge: .bottom) { homeBarSlot }
          .toolbar(.hidden, for: .tabBar)
      }
      Tab(value: HomeTab.explore) {
        ExploreView(savedLink: $savedLink, bannerHeld: !parkedShares.isEmpty || waitingToShow != nil)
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
                  .mapChrome(HomeHeaderShape(), palette: palette)
                  .contentShape(Rectangle())
              }
              .accessibilityLabel(copy("search.placeholder"))
              .accessibilityIdentifier("library-search")
            }
            .padding(.horizontal, ShelvrStyle.Space.screen)
            .padding(.bottom, ShelvrStyle.Space.related)
            .background(palette.background.ignoresSafeArea(edges: .top))
          }
          .safeAreaInset(edge: .bottom) {
            homeBarSlot
              .frame(maxWidth: .infinity)
              .background {
                if showHomeActions {
                  let fadeHeight = ShelvrStyle.tileSide
                  VStack(spacing: 0) {
                    LinearGradient(colors: [palette.background.opacity(0), palette.background],
                      startPoint: .top, endPoint: .bottom)
                      .frame(height: fadeHeight)
                    palette.background.ignoresSafeArea(edges: .bottom)
                  }
                  .padding(.top, -fadeHeight)
                  .allowsHitTesting(false)
                }
              }
          }
          .toolbar(.hidden, for: .tabBar)
      }
    }
    .ignoresSafeArea(.container, edges: .top)
  }

  private var showHomeActions: Bool {
    return !access.loading && !access.locked && path.isEmpty && !(tab == .map && mapSearchFocused)
  }

  private var waitingToShow: ShareInbox.Waiting? {
    guard let waiting = waitingShares.waiting, !waiting.dismissed, !access.loading, !access.pro else { return nil }
    return waiting
  }

  private var bannerBottom: CGFloat { (tab == .map ? 100 : 12) + homeBarHeight }

  private var atHome: Bool { tab == .explore && path.isEmpty && sheet != .addSpots }

  private var reviewPromptReady: Bool {
    returnedFromSave && parkedShares.isEmpty && path.isEmpty && sheet == nil && !access.loading && !access.locked
      && !mapSearchFocused && !cancelSurveyShowing
  }

  private var homeBarSlot: some View {
    ZStack {
      if showHomeActions {
        HomeBar(tab: $tab, add: { open("/add-spots") }, goOut: goOut)
          .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
      }
    }
    .animation(.snappy(duration: 0.3), value: showHomeActions)
    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { homeBarHeight = $0 }
  }

  private func goOut() {
    librarySearchSeed = nil
    setPath(path + [.goOut(city: goOutLookup.start(inView: mapCity))])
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
          HomeBanner(title: copy("capture.linkSaved"), action: copy("capture.viewSave")) {
            clearBanner()
            setPath([banner])
          } dismiss: {
            clearBanner()
          }
          .padding(.horizontal, 20)
          .padding(.bottom, bannerBottom)
          .id(banner)
        } else if let waiting = waitingToShow, path.isEmpty {
          HomeBanner(title: copy(waiting.onlyLinks ? "share.linksWaiting" : "share.itemsWaiting", count: waiting.count),
            detail: copy(waiting.onlyPhotos ? "freePlan.photosNeedPro" : "freePlan.leftBody"),
            action: copy("freePlan.seePlans"), expires: false,
            perform: waitingShares.seePlans, dismiss: waitingShares.dismiss)
            .padding(.horizontal, 20)
            .padding(.bottom, bannerBottom)
            .id(waiting.count)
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
        case "add-place":
          AddPlaceView { city in
            guard path.last == link else { return }
            path = PlanRoutes.pathAfterPlaceSave(path, otherwise: .city(city))
          }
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
            path = PlanRoutes.pathAfterSave(path, reveal: SaveSpotReveal.afterPaste(id))
          }
        case "library-search":
          LibrarySearchView(seed: access.pro ? $librarySearchSeed : .constant(nil), history: $recentSearches)
            .id(searchRequestID)
            .navigationTitle(copy("navigation.search"))
        case "saves": LibraryView(screen: .saves)
        case "review-saves": LibraryView(screen: .review)
        case "spots" where link.path.count == 2:
          SaveSpotRevealView(id: link.path[1], done: PlanRoutes.revealReturnsToPlan(path) ? {
            guard path.last == link else { return }
            path.removeLast()
          } : nil) { city in
            guard path.last == link else { return }
            tab = .map
            path = city.map { [.city($0)] } ?? []
          } fix: { place in
            guard path.last == link else { return }
            path.append(.editPlaces(link.path[1], finding: place))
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
            default: path = [SaveSpotReveal.landing(on: link.path[1], after: link)]
            }
          }.id(link)
        case "city" where link.path.count == 2: CityPageView(city: link.path[1]) { setPath(path + [$0]) }.id(link.path[1])
        case "cities": LibraryCitiesView()
        case "item" where link.path.count == 2: LibraryItemView(id: link.path[1], from: link.query.first { $0.name == "from" }?.value, open: open)
        case "edit-save-places":
          if let id = link.query.first(where: { $0.name == "itemId" })?.value {
            LibraryPlaceEditor(id: id, finding: link.query.first { $0.name == "place" }?.value).id(id)
          } else { ShellDestination() }
        case "new-trip", "date-plan", "go-out": planning(link)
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
          } else { ShellDestination() }
        case "calendar":
          CalendarView(palette: palette, city: link.query.first { $0.name == "city" }?.value,
            initialDay: link.query.first { $0.name == "date" }?.value.flatMap(PlanDay.init))
        case "photo": PhotoSaveView()
        case "how-to-share": HowToShareView(open: open)
        case "plan-gate", "paywall": PlanGateView()
        default: ShellDestination()
        } }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .scrollContentBackground(.hidden)
        .background(palette.background.ignoresSafeArea())
        .toolbarTitleDisplayMode(.inline)
      }
    }
    .modifier(CancelSurveyCard(home: atHome, showing: $cancelSurveyShowing))
    .modifier(TrialReminderObserver(home: atHome))
    .modifier(SiriFolderRefresh(entitled: access.pro))
    .modifier(ReviewPromptObserver(ready: reviewPromptReady) { reviewPromptReady })
    .environment(access)
    .environment(support)
    .sheet(item: $sheet) { shown in
      switch shown {
      case .addSpots:
        AddSpotsView { route in
          sheet = nil
          guard let link = PlanRoutes.fromAddSpots(route) else { return }
          setPath(path + [link])
        }
        .environment(\.palette, palette.raised)
      case .billing(let destination):
        BillingSheet(destination: destination, confirmed: { access.retry += 1 })
      }
    }
    .task(id: access.retry) { await access.readPlan(backend) }
    .task(id: "\(access.retry):\(access.plan == nil):\(access.pro)") { await access.readAllowance(backend) }
    .onChange(of: scenePhase == .active ? access.savingRoom : nil, initial: true) { _, room in
      if let room { waitingShares.release(room) }
    }
    .task(id: goOutLookup.searchAttempt) { await goOutLookup.followSearch(backend.curatedCity(named: "")) }
    .task(id: "\(goOutLookup.search?.open == true):\(goOutLookup.savedAttempt)") {
      if goOutLookup.search?.open == true { await goOutLookup.followSaved(backend.fetchedLibraryCities()) }
    }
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

  @ViewBuilder private func planning(_ link: AppLink) -> some View {
    let replace: (AppLink) -> Void = { next in
      if path.last == link { path[path.count - 1] = next }
    }
    switch PlanRoutes.destination(link) {
    case let .trip(city, listID, start):
      TripPlannerFlow(city: city, listID: listID, start: start, include: PlanRoutes.tripInclude(link), open: replace).id(link)
    case let .goOut(city, listID, day):
      GoOutView(city: city, listID: listID, date: day, first: PlanRoutes.firstSpot(link), include: PlanRoutes.tripInclude(link),
        from: "go_out", open: replace).id(link)
    case let .date(city, listID, day):
      CityDateView(city: city, listID: listID, selectedDate: day, savedID: PlanRoutes.savedDateID(link),
        firstSpot: PlanRoutes.firstSpot(link)) { setPath(path + [$0]) }.id(link)
    case let .listCities(id, start):
      SocialQuery(query: "sharedLists:getSharedList", arguments: ["listId": id], type: SharedListDetail?.self) { list in
        SharedPlanCityPicker(cities: .init(list), listID: id, start: start)
      }
      .id(id)
      .navigationTitle(copy("sharedLists.title"))
    case let .dateCities(day):
      PlanCityView(target: { .datePlan(city: $0, date: day) })
    case let .goOutCities(day):
      PlanCityView(target: { .goOut(city: $0, date: day) }, search: goOutLookup.search, singleCity: replace)
    case nil: ShellDestination()
    }
  }

  private func navigate(to link: AppLink, fromPersonalIntent: Bool = false) {
    librarySearchSeed = nil
    if sheet == .addSpots, !SaveSpotReveal.fromShare(link) { sheet = nil }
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
    case ["paywall"]: sheet = .billing(.paywall)
    case ["sign-in"]: break
    case _ where SaveSpotReveal.fromShare(link):
      let landed = SaveSpotReveal.arrive(link, over: path, returnedTo: returnedTo, sameTab: returnedTab.map { $0 == tab } ?? true,
        sheetOpen: sheet == .addSpots, parked: parkedShares)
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
    if next.last?.path == ["add-spots"] {
      path = Array(next.dropLast())
      sheet = .addSpots
    } else if let link = next.last, link.query.isEmpty, link.path == ["map"] || link.path == ["home"] {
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
  @Environment(\.copy) private var copy

  var body: some View {
    ContentUnavailableView(copy("common.unavailable"), systemImage: "rectangle.dashed")
      .navigationTitle("")
  }
}

private struct PlanCityView: View {
  let target: (String) -> AppLink
  var search: CuratedCity?
  var singleCity: ((AppLink) -> Void)?
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @State private var cities: [LibraryCity]?
  @State private var failed = false
  @State private var attempt = 0
  @State private var query = ""
  @State private var curated: CuratedCity?
  @State private var answered = ""
  @State private var searchFailed: String?
  @State private var searchAttempt = 0
  @State private var left = false

  private var name: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    Group {
      if failed {
        Button(copy("common.retry")) { attempt += 1 }
      } else if let cities {
        if (curated ?? search)?.open == true {
          VStack(spacing: 0) {
            TripSearchField(prompt: copy("tripSetup.searchCity"), text: $query, palette: palette)
              .padding(.horizontal, ShelvrStyle.Space.screen).padding(.vertical, ShelvrStyle.Space.related)
            list(cities.map(\.city).filter { name.isEmpty || $0.localizedStandardContains(name) })
          }
        } else if cities.isEmpty {
          ContentUnavailableView(copy("plan.emptyTitle"), systemImage: "mappin",
            description: Text(copy("homePlaces.planNeedsPlaces")))
        } else {
          list(cities.map(\.city))
        }
      } else {
        ProgressView()
      }
    }
    .navigationTitle(copy("plan.make"))
    .task(id: attempt) {
      failed = false
      do {
        for try await listed in backend.libraryCities() {
          cities = listed.withPlaces
        }
      } catch { if !Task.isCancelled { failed = true } }
    }
    .onDisappear { left = true }
    .task(id: onlyTarget) {
      if let onlyTarget, !left { singleCity?(onlyTarget) }
    }
    .task(id: "\(searchAttempt):\(name)") {
      searchFailed = nil
      do {
        if !name.isEmpty { try await Task.sleep(for: .milliseconds(300)) }
        for try await found in backend.curatedCity(named: name) {
          curated = found
          answered = name
        }
      } catch { if !Task.isCancelled { searchFailed = name } }
    }
  }

  private var onlyTarget: AppLink? {
    GoOutCities.withoutChoosing(saved: cities?.map(\.city) ?? [], search: curated ?? search).map(target)
  }

  @ViewBuilder private func list(_ names: [String]) -> some View {
    switch GoOutCities.matches(name, saved: names, found: curated, answered: answered, failed: searchFailed) {
    case .loading:
      ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
    case .failed:
      Button(copy("common.retry")) { searchAttempt += 1 }.frame(maxWidth: .infinity, maxHeight: .infinity)
    case .none:
      ContentUnavailableView(copy(name.isEmpty ? "plan.emptyTitle" : "hybrid.noCity"), systemImage: "mappin")
    case let .cities(added, names):
      PaletteList {
        if let added { NavigationLink(added, value: target(added)) }
        ForEach(names, id: \.self) { NavigationLink($0, value: target($0)) }
      }
    }
  }
}

private enum ShellSheet: Hashable, Identifiable {
  case addSpots
  case billing(BillingDestination)

  var id: Self { self }
}
