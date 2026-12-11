import MapKit
import ShelvrKit
import SwiftUI

struct SignedInView: View {
  @Environment(Backend.self) private var backend
  @State private var access = PlanAccess()
  @Binding var pendingLink: AppLink?
  @Environment(InviteEntry.self) private var invites
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var tab = HomeTab.map
  @State private var mapSearchFocused = false
  @State private var mapCity: String?
  @State private var librarySearchFocused = false
  @State private var librarySearchSeed: SearchTabView.SearchSeed?
  @State private var billing: BillingDestination?
  @State private var path: [AppLink] = []
  @State private var stampMessage: String?
  @State private var savedLink: AppLink?
  @State private var homeBarHeight: CGFloat = 0
  @State private var returnedFromSave = false
  @State private var cancelSurveyShowing = false

  private var homeViews: some View {
    return VStack(spacing: 0) {
      TabView(selection: $tab) {
        Tab(value: HomeTab.calendar) { tabRoot(.calendar, palette: palette) { CalendarView(palette: palette, city: mapCity) } }
        Tab(value: HomeTab.map) {
          SavedPlacesMap(open: open, plan: { setPath(path + [$0]) }, cityInView: $mapCity, searchFocusChanged: { mapSearchFocused = $0 })
            .toolbar(.hidden, for: .tabBar)
        }
        Tab(value: HomeTab.explore) {
          tabRoot(.explore, palette: palette) { ExploreView() }
        }
        Tab(value: HomeTab.search) {
          tabRoot(.search, palette: palette) {
            SearchTabView(seed: access.pro ? $librarySearchSeed : .constant(nil), focusChanged: { librarySearchFocused = $0 })
          }
        }
      }
      .ignoresSafeArea(.container, edges: .top)
      .mask { UnevenRoundedRectangle(bottomLeadingRadius: 40, bottomTrailingRadius: 40, style: .continuous).padding(.top, -120) }
      homeBarSlot
    }
    .background(palette.window.ignoresSafeArea())
  }

  private func tabRoot(_ tab: HomeTab, palette: HomeChromePalette, @ViewBuilder content: () -> some View) -> some View {
    content()
      .safeAreaInset(edge: .top, spacing: 0) {
        HomeHeader(palette: palette, open: open) {
          HomeHeaderTitle(title: copy(tab.titleKey), subtitle: mapCity, palette: palette)
        }
        .padding(.horizontal, 20).padding(.bottom, 8)
        .background(palette.background.ignoresSafeArea(edges: .top))
      }
      .toolbar(.hidden, for: .tabBar)
  }

  private var showHomeActions: Bool {
    let searching = switch tab {
    case .map: mapSearchFocused
    case .search: librarySearchFocused
    case .calendar, .explore: false
    }
    return !access.loading && !access.locked && path.isEmpty && !searching
  }

  private var reviewPromptReady: Bool {
    returnedFromSave && path.isEmpty && billing == nil && !access.loading && !access.locked
      && !mapSearchFocused && !librarySearchFocused && !cancelSurveyShowing
  }

  private var homeBarSlot: some View {
    ZStack {
      if showHomeActions { HomeTabBar(selection: $tab).transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity)) }
    }
    .animation(.snappy(duration: 0.3), value: showHomeActions)
    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { homeBarHeight = $0 }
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
          .padding(.bottom, (tab == .map ? 100 : 12) + homeBarHeight)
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
            savedLink = .item(id)
          }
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
          }.id(link)
        case "city" where link.path.count == 2: CityPageView(city: link.path[1]) { setPath(path + [$0]) }.id(link.path[1])
        case "cities": LibraryCitiesView()
        case "item" where link.path.count == 2: LibraryItemView(id: link.path[1], from: link.query.first { $0.name == "from" }?.value, open: open)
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
              PlanWhenView(city: city, listID: listID, from: "go_out") { next in
                if path.last == link { path[path.count - 1] = next }
              }.id(link)
            } else {
              let date = link.query.first { $0.name == "date" }?.value
              CityDateView(city: city, listID: listID, selectedDate: date.flatMap(PlanDay.init)).id(link)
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
            PlanCityView(trip: link.path.first == "new-trip", date: link.query.first { $0.name == "date" }?.value) { target in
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
      returnedFromSave = ReviewPrompt.returnedFromSave(from: previous, to: path)
      if !path.isEmpty {
        librarySearchSeed = nil
        savedLink = nil
      }
    }
    .onChange(of: tab) { _, destination in
      if destination != .search { librarySearchSeed = nil }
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
      librarySearchSeed = SearchTabView.SearchSeed(term: term)
    }
    switch link.path {
    case ["map"], ["share"], ["plan-gate"]: tab = .map; path = []
    case ["home"]: tab = librarySearchSeed == nil ? .explore : .search; path = []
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
              parts.path = trip ? "/new-trip" : date == nil ? "/go-out" : "/date-plan"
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
