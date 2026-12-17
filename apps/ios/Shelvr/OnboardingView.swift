import ConvexMobile
import MapKit
import ShelvrKit
import SwiftUI
import UserNotifications

struct OnboardingGate: View {
  @Binding var pendingLink: AppLink?
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @State private var account: String?
  @State private var failed = false
  @State private var unreachable = false
  @State private var attempt = 0

  var body: some View {
    Group {
      if let account {
        OnboardingAccount(account: account, pendingLink: $pendingLink).id(account)
      } else if failed {
        Button(copy("common.retry")) { attempt += 1 }
      } else if unreachable {
        OfflineView { attempt += 1 }
      } else { ProgressView() }
    }
    .task(id: attempt) {
      try? await Task.sleep(for: .seconds(8))
      if !Task.isCancelled, account == nil, !failed { unreachable = true }
    }
    .task(id: attempt) {
      failed = false
      unreachable = false
      do {
        for try await user in backend.query("users:getCurrentUser", as: AccountView.CurrentUser?.self) {
          try Task.checkCancellation()
          if let id = user?._id, backend.userID == id {
            account = id
          } else { account = nil }
          failed = account == nil
          unreachable = false
        }
      } catch { if !Task.isCancelled { failed = true } }
    }
  }
}

private struct OnboardingAccount: View {
  let account: String
  @Binding var pendingLink: AppLink?
  @AppStorage private var complete: Bool
  @State private var finale: OnboardingAnswers?

  init(account: String, pendingLink: Binding<AppLink?>) {
    self.account = account
    _pendingLink = pendingLink
    _complete = AppStorage(wrappedValue: false, "swift.onboarded." + account)
  }

  var body: some View {
    if complete {
      SignedInView(pendingLink: $pendingLink).modifier(OnboardingReplay(account: account))
        .onAppear { UserDefaults.standard.set(true, forKey: WelcomeHandoff.finishedKey) }
        .accessibilityHidden(finale != nil)
        .overlay {
          if let finale {
            OnboardingAllSet(answers: finale) { withAnimation(.easeOut(duration: 0.3)) { self.finale = nil } }
              .accessibilityAddTraits(.isModal)
              .transition(.opacity)
          }
        }
    } else {
      OnboardingForm(account: account, onSignIn: nil) { answers in
        UserDefaults.standard.set(true, forKey: WelcomeHandoff.finishedKey)
        finale = answers
        complete = true
      }
    }
  }
}

struct OnboardingForm: View {
  @Environment(PushDevice.self) private var pushDevice
  let account: String?
  let onSignIn: ((WelcomeHandoff.Purpose) -> Void)?
  let onFinished: (OnboardingAnswers) -> Void
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @State private var progress: OnboardingProgress
  @Environment(\.dynamicTypeSize) private var type
  @Environment(\.palette) private var palette
  @State private var busy = false
  @State private var errorKey: String?
  @State private var paywall = false
  @State private var purchased = false
  @State private var free = false
  @State private var entered = Date()
  @State private var unavailable = false
  @State private var invite: InviteState?
  @State private var inviting = false
  @State private var invited = false
  @State private var inviteDue = false
  @State private var cityQuery = ""
  @State private var practiceShare = false
  @State private var openerPages = Set<Int>()
  @State private var completion = OnboardingCompletion()
  @State private var width: CGFloat = 0
  @State private var viewport: CGFloat = 0
  @Environment(\.colorScheme) private var scheme
  @State private var autoAdvance: Task<Void, Never>?

  init(account: String?, onSignIn: ((WelcomeHandoff.Purpose) -> Void)?, onFinished: @escaping (OnboardingAnswers) -> Void = { _ in }) {
    self.account = account
    self.onSignIn = onSignIn
    self.onFinished = onFinished
    let data = UserDefaults.standard.data(forKey: WelcomeHandoff.progressKey(account))
    var draft = data.flatMap { try? JSONDecoder().decode(OnboardingProgress.self, from: $0) } ?? OnboardingProgress()
    draft.resume()
    _progress = State(initialValue: draft)
  }

  private var mapsDue: Bool {
    let steps = OnboardingProgress.Step.allCases
    return (steps.firstIndex(of: progress.step) ?? 0) >= (steps.firstIndex(of: .cityEcho) ?? 0)
  }

  private var spotsMapHeight: CGFloat { min(max((viewport - 150).rounded(), 360), 600) }

  private var reel: SampleReel? {
    SampleReel.all.first { $0.id == StarterCity.previewed(progress.city) }
  }

  var body: some View {
    NavigationStack {
      Group {
        if progress.step == .opener {
          ViewThatFits(in: .vertical) {
            OnboardingOpener(palette: palette, viewedPages: $openerPages)
            ScrollView { OnboardingOpener(palette: palette, viewedPages: $openerPages).fixedSize(horizontal: false, vertical: true) }
          }
          .padding(.horizontal, 24).padding(.top, 12).padding(.bottom, 8)
        } else {
          ScrollView {
            VStack(alignment: .leading, spacing: 14) {
              if let payoff = progress.payoffKey { payoffLine(payoff).id(payoff) }
              content
              if let errorKey { Text(copy(errorKey)).foregroundStyle(palette.danger) }
            }.frame(maxWidth: .infinity, alignment: .leading).padding(ShelvrStyle.Space.focus)
              .onChange(of: progress.step) { autoAdvance?.cancel() }
          }
          .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height in
            if progress.step != .ahaShare { viewport = height }
          }
        }
      }
      .background(palette.background.ignoresSafeArea())
      .foregroundStyle(palette.foreground)
      .safeAreaInset(edge: .bottom) {
        if progress.step != .ahaShare {
          VStack(spacing: 0) {
            Button { proceed(skip: false) } label: {
              Text(copy(progress.step == .opener ? "opener.getStarted" :
                progress.step == .notifications ? "onboardingNotify.allow" :
                progress.step == .summary ? "firstPlan.keep" : "common.continue"))
            }
            .buttonStyle(ShelvrPrimaryStyle(compact: progress.step == .opener))
            .disabled(busy || progress.needsAnswer)
            if progress.step == .opener, let onSignIn {
              WelcomeInviteOffer(palette: palette)
              Button { onSignIn(.existing) } label: {
                (Text(copy("onboarding.haveAccount") + " ").foregroundStyle(palette.muted)
                  + Text(copy("onboarding.signIn")).fontWeight(.bold).foregroundStyle(palette.foreground))
                  .font(.subheadline)
                  .frame(maxWidth: .infinity, minHeight: 44)
              }.buttonStyle(.plain)
            }
          }
          .padding(.horizontal, progress.step == .opener ? ShelvrStyle.Space.inset : ShelvrStyle.Space.focus)
          .padding(.vertical, ShelvrStyle.Space.related).background(palette.background)
        }
      }
      .navigationBarTitleDisplayMode(.inline)
      .toolbar(progress.step == .opener ? .hidden : .visible, for: .navigationBar)
      .toolbar {
        if progress.step != .opener {
          ToolbarItem(placement: .topBarLeading) {
            Button { goBack() } label: { Label(copy("common.back"), systemImage: "chevron.left") }
          }
          ToolbarItem(placement: .principal) {
            let steps = progress.steps
            ProgressView(value: Double(steps.firstIndex(of: progress.step) ?? 0), total: Double(steps.count - 1))
              .tint(palette.primaryText).frame(width: 128)
          }
          if progress.step != .goal && progress.step != .summary {
            ToolbarItem(placement: .topBarTrailing) {
              Button(copy("onboardingQ.skip")) { proceed(skip: true) }
            }
          }
        }
      }
      .disabled(busy)
      .onChange(of: progress.step, initial: true) { _, step in
        cityQuery = ""
        entered = Date()
        if progress.viewed?.contains(step) != true {
          progress.viewed = (progress.viewed ?? []).union([step]); persist()
          Analytics.capture("onboarding_step_viewed", progress.stepProperties(step))
        }
      }
      .task {
        if account != nil, progress.awaitingAccountAccess == true {
          busy = true
          await checkAccess(skipped: false)
        } else if progress.step == .notifications,
          await UNUserNotificationCenter.current().notificationSettings().authorizationStatus != .notDetermined {
          progress.step = .summary; persist()
        }
      }
      .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
      .task(id: "\(reel?.id ?? "")-\(Int(width))-\(Int(spotsMapHeight))-\(scheme == .dark)-\(mapsDue)") {
        guard let reel, width > 64, mapsDue else { return }
        async let photos = SampleMapPictures.photos(reel.coordinates)
        _ = await SampleMapPictures.picture(reel.coordinates, key: reel.id, size: CGSize(width: width - 48, height: spotsMapHeight),
          top: OnboardingSampleMap.top(badge: true), dark: scheme == .dark)
        _ = await photos
      }
      .sheet(isPresented: $practiceShare) {
        PracticeShareGuide {
          practiceShare = false
          proceed(skip: false)
        }.paletteSheet()
      }
      .sheet(isPresented: $paywall, onDismiss: {
        if purchased || free || unavailable { finish(offerInvite: !invited) } else if !invited { inviteDue = true; offerDueInvite() }
      }) {
        BillingSheet(destination: .paywall, placement: "onboarding", goalVariables: goalVariables,
          availabilityChanged: { available in
            unavailable = !available
            if !available { paywall = false }
          }, confirmed: { purchased = true })
      }
      .sheet(isPresented: $inviting) {
        if let invite { FriendInviteSheet(state: invite, plan: answers.plan).paletteSheet() }
      }
      .onChange(of: invite == nil) { if invite == nil { inviting = false } else { offerDueInvite() } }
      .task(id: account) {
        guard account != nil else { return }
        do {
          for try await state in backend.query("invites:getInvite", as: InviteState?.self) { invite = state }
        } catch {}
      }
    }
  }

  @ViewBuilder private var content: some View {
    switch progress.step {
    case .opener: EmptyView()
    case .savedCount, .been, .carousel: EmptyView()
    case .style:
      title("firstPlan.style")
      photoOptions([(.coffee, "trip.slotCoffee"), (.dinner, "datePlan.slotDinner"),
        (.drinks, "trip.slotDrinks"), (.walk, "trip.slotWalk"),
        (.dessert, "trip.slotDessert")], selected: $progress.style)
    case .spend:
      title("firstPlan.spend")
      options([(.simple, "🌱", "firstPlan.simple"), (.extra, "✨", "firstPlan.extra")], selected: $progress.spend)
    case .party:
      title("firstPlan.party")
      options([(.solo, "🎒", "firstPlan.solo"), (.couple, "❤️", "firstPlan.couple"),
        (.friends, "🤝", "firstPlan.friends"), (.family, "🏡", "firstPlan.family")], selected: $progress.party)
    case .focus:
      title("firstPlan.focus")
      photoOptions([(.sights, "tripPlanner.interestSights"), (.food, "tripPlanner.interestFood"),
        (.outdoors, "tripPlanner.interestOutdoors")], selected: $progress.focus)
    case .duration:
      title("trip.howManyDays")
      ForEach(1...3, id: \.self) { count in
        ShelvrChoice(title: copy("trip.dayCount", count: count), selected: progress.duration == count) {
          progress.duration = count
          persist()
          advanceSoon()
        }
      }
    case .goal:
      title("onboardingQ.forkTitle")
      ForEach(["date", "travel"], id: \.self) { goal in
        let key = "onboardingQ.goal" + goal.capitalized
        ShelvrChoice(title: copy(key), detail: copy(key + "Body"), emoji: goal == "travel" ? "✈️" : "🍷",
          prominent: true, selected: progress.goals == [goal]) {
          progress.choose(goal: goal); persist()
          advanceSoon()
        }
      }
      Label(copy("onboardingQ.forkNote"), systemImage: "arrow.triangle.branch")
        .font(.subheadline).foregroundStyle(palette.muted).padding(.top, 4)
    case .city:
      title(progress.plansTrip ? "onboardingQ.cityTitleTrip" : "onboardingQ.cityTitleOut")
      Text(copy("onboardingQ.cityBody")).foregroundStyle(palette.muted)
      HStack {
          Image(systemName: "magnifyingglass").accessibilityHidden(true)
          TextField(copy("goal.citySearch"), text: $cityQuery).autocorrectionDisabled()
        }.padding(12).background(palette.surface, in: .rect(cornerRadius: 14))
      let cities = SampleReel.all.filter { cityQuery.isEmpty || copy($0.cityKey).localizedStandardContains(cityQuery) ||
        $0.id.replacingOccurrences(of: "-", with: " ").localizedStandardContains(cityQuery) }
      LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: type.isAccessibilitySize ? 1 : 2), spacing: 12) {
        ForEach(cities.sorted { copy($0.cityKey).localizedStandardCompare(copy($1.cityKey)) == .orderedAscending }) { city in
          CityPhotoChoice(title: copy(city.cityKey), picture: city.poster, selected: progress.city == city.id) {
            progress.city = city.id
            proceed(skip: false)
          }
        }
      }
      Button(copy(progress.plansTrip ? "interests.cityNotSure" : "goal.citySomewhere")) {
        proceed(skip: true)
      }.buttonStyle(.bordered)
    case .chart:
      title("onboardingChart.title")
      let trip = !progress.goals.contains("date") && progress.goals.contains("travel")
      OnboardingRisingChart(
        lost: copy("onboardingChart.lost"),
        goal: copy(progress.goals.contains("date") ? "onboardingChart.goalDate" : trip ? "onboardingChart.goalTrip" : "onboardingChart.goalWeekend"),
        now: copy("onboardingChart.now"),
        when: copy(trip ? "onboardingChart.whenTrip" : "onboardingChart.whenWeekend")
      )
      Text(copy("onboardingChart.body")).font(.body).foregroundStyle(palette.muted).padding(.top, 12)
    case .cityEcho:
      if let reel {
        PlanPostcard(plan: answers.plan)
          .padding(ShelvrStyle.Space.related)
          .background(palette.surface, in: .rect(cornerRadius: ShelvrStyle.Radius.story))
          .overlay { RoundedRectangle(cornerRadius: ShelvrStyle.Radius.story).strokeBorder(palette.border) }
          .padding(.bottom, ShelvrStyle.Space.row)
        Text(copy(progress.city == nil ? "onboardingStatement.cityStart" : "onboardingStatement.cityPicked",
          ["city": copy(reel.cityKey)])).firstRunTitle()
      }
    case .ahaShare:
      title("aha.shareTitle")
      if let reel {
        OnboardingReelCard(poster: "library-city-" + reel.id, embed: reel.url.appending(path: "embed/"), creator: reel.creator,
          result: copy("aha.reelTeaser", ["city": copy(reel.cityKey)])) {
          practiceShare = true
        }
      }
    case .firstSave:
      Image(systemName: "bookmark.fill").font(.largeTitle).foregroundStyle(palette.primaryText)
        .frame(width: 80, height: 80).background(ShelvrStyle.accent.opacity(0.16), in: Circle())
        .frame(maxWidth: .infinity).padding(.top, 72).accessibilityHidden(true)
      Text(copy("onboardingStatement.firstSave")).firstRunTitle()
        .multilineTextAlignment(.center).frame(maxWidth: .infinity)
    case .ahaSpots:
      if let reel {
        Text(copy("aha.cityPlaces", ["city": copy(reel.cityKey)])).firstRunTitle()
        sampleMap(reel, badge: copy("aha.addedTo", ["city": copy(reel.cityKey)]), drop: true, height: spotsMapHeight)
        Text(copy("aha.fromReel", ["handle": reel.creator])).font(.footnote)
      }
    case .notifications:
      title("onboardingNotify.title")
      Text(copy(progress.plansTrip ? "onboardingNotify.sub" : "onboardingNotify.subDate")).foregroundStyle(palette.muted)
      if let reel {
        if progress.plansTrip {
          notificationPreview(copy("reminder.tripEveTitle", ["city": copy(reel.cityKey)]),
            message: copy("reminder.tripEveBody", count: reel.places.count))
        }
        if let first = reel.places.first {
          notificationPreview(copy("reminder.visitTitle"), message: copy("reminder.visitBody", ["title": first.name]))
        }
      }
    case .summary:
      FirstPlanCard(plan: answers.plan)
      if account == nil {
        Text(copy("onboardingSummary.signIn")).font(.footnote).foregroundStyle(palette.muted)
      }
    }
  }

  private var answers: OnboardingAnswers {
    OnboardingAnswers(plan: FirstPlan(progress), saved: !progress.skippedShare && reel != nil)
  }

  private func photoOptions<T: Hashable & RawRepresentable>(_ values: [(T, String)], selected: Binding<T?>) -> some View where T.RawValue == String {
    ForEach(values, id: \.0) { value, key in
      ShelvrChoice(title: copy(key), picture: "plan-" + value.rawValue, selected: value == selected.wrappedValue) {
        selected.wrappedValue = value
        persist()
        advanceSoon()
      }
    }
  }

  private func options<T: Hashable>(_ values: [(T, String, String)], selected: Binding<T?>) -> some View {
    ForEach(values, id: \.0) { value, emoji, key in
      ShelvrChoice(title: copy(key), emoji: emoji, selected: value == selected.wrappedValue) {
        selected.wrappedValue = value
        persist()
        advanceSoon()
      }
    }
  }

  private func advanceSoon() {
    let step = progress.step
    autoAdvance?.cancel()
    autoAdvance = Task {
      try? await Task.sleep(for: .milliseconds(250))
      if !Task.isCancelled, progress.step == step { proceed(skip: false) }
    }
  }

  private func payoffLine(_ key: String) -> some View {
    let emoji = progress.plansTrip ? "✈️" : "🍷"
    let text = copy(key)
    return HStack(alignment: .firstTextBaseline, spacing: 8) {
      Text(emoji).accessibilityHidden(true)
      Text(text).font(.subheadline.weight(.semibold))
    }
    .padding(.horizontal, 14).padding(.vertical, 9)
    .background(Color("AccentColor").opacity(0.16), in: Capsule())
    .transition(.move(edge: .top).combined(with: .opacity))
  }

  private func notificationPreview(_ title: String, message: String) -> some View {
    HStack(alignment: .top, spacing: 12) {
      FirstRunPicture(name: "first-run-icon", ext: "png").frame(width: 38, height: 38).clipShape(.rect(cornerRadius: 9))
      VStack(alignment: .leading, spacing: 4) {
        Text(title).font(.headline.bold())
        Text(message).font(.subheadline)
      }
    }.padding(16).frame(maxWidth: .infinity, alignment: .leading)
      .background(palette.surface, in: .rect(cornerRadius: 20))
      .overlay { RoundedRectangle(cornerRadius: 20).strokeBorder(palette.border) }
  }

  private func sampleMap(_ reel: SampleReel, badge: String? = nil, drop: Bool = false, height: CGFloat = 240) -> some View {
    OnboardingSampleMap(key: reel.id, names: reel.places.map(\.name), places: reel.coordinates, badge: badge, drop: drop, height: height)
  }

  private func title(_ key: String) -> some View {
    Text(copy(key)).firstRunTitle()
  }

  private func persist() {
    if let data = try? JSONEncoder().encode(progress) {
      UserDefaults.standard.set(data, forKey: WelcomeHandoff.progressKey(account))
    }
  }

  private func recordCompletion(skipped skip: Bool) {
    if progress.completed?.contains(progress.step) != true {
      progress.completed = (progress.completed ?? []).union([progress.step]); persist()
      var properties = progress.stepProperties(progress.step)
      properties["skipped"] = skip
      if progress.step == .goal, let goal = progress.goals.first { properties["goal"] = goal }
      properties["duration_ms"] = max(0, Int(Date().timeIntervalSince(entered) * 1000))
      Analytics.capture("onboarding_step_completed", properties)
    }
  }

  private func proceed(skip: Bool) {
    guard !busy else { return }
    errorKey = nil
    if progress.step == .notifications {
      busy = true
      Task {
        let granted = skip ? false : (try? await pushDevice.requestAuthorization()) == true
        Analytics.capture("onboarding_notifications", ["action": skip ? "skip" : "allow", "granted": granted,
          "flow_version": OnboardingProgress.flowVersion])
        if granted { pushDevice.retryEnrollment() }
        recordCompletion(skipped: skip); progress.advance(); persist(); busy = false
      }
    } else if progress.step == .summary {
      busy = true
      Task { await checkAccess(skipped: skip) }
    } else if progress.step == .ahaSpots {
      busy = true
      Task {
        let settings = await UNUserNotificationCenter.current().notificationSettings()
        recordCompletion(skipped: skip)
        if settings.authorizationStatus == .notDetermined { progress.advance() } else { progress.step = .summary }
        persist(); busy = false
      }
    } else {
      recordCompletion(skipped: skip); progress.advance(skipping: skip); persist()
    }
  }

  private func goBack() {
    guard progress.step == .summary else { progress.back(); persist(); return }
    busy = true
    Task {
      let status = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
      progress.back(notificationsAnswered: status != .notDetermined)
      persist(); busy = false
    }
  }

  private func checkAccess(skipped: Bool) async {
    defer { busy = false }
    guard let account else {
      recordCompletion(skipped: skipped)
      progress.awaitingAccountAccess = true
      persist()
      onSignIn?(.afterQuestions)
      return
    }
    guard backend.userID == account, !Task.isCancelled else { return }
    do {
      for try await plan in backend.query("subscriptions:getEntitlement", as: ServerPlan.self, live: true) {
        try Task.checkCancellation()
        guard backend.userID == account else { return }
        if plan.entitled { recordCompletion(skipped: skipped); purchased = true; finish(); return }
        break
      }
      for try await open in backend.query("freeSaves:freePlanOpen", as: Bool.self) {
        try Task.checkCancellation()
        guard backend.userID == account else { return }
        progress.awaitingAccountAccess = nil
        persist()
        recordCompletion(skipped: skipped); free = open; purchased = false; unavailable = false; paywall = true; return
      }
    } catch { errorKey = "errors.tryAgain" }
  }

  private var goalVariables: [String: String] {
    let city = SampleReel.all.first { $0.id == progress.city }
    return progress.paywallVariables(cityName: city.map { copy($0.cityKey) }, copy: copy)
  }

  private func offerDueInvite() {
    guard inviteDue, invite != nil, !paywall else { return }
    inviteDue = false
    invited = true
    inviting = true
  }

  private func finish(offerInvite: Bool = false) {
    guard let account else { return }
    var finale = answers
    finale.offerInvite = offerInvite
    let entry = OnboardingHandoff(cities: progress.visitedCities.sorted(), url: progress.skippedShare ? nil : reel?.url,
      operation: progress.demoOperationID, space: nil)
    do {
      guard let owner = try completion.commit(for: account, currentAccount: backend.userID, save: {
        try entry.save(account)
        try finale.plan.keep(for: account)
      }) else { return }
      UserDefaults.standard.set(reel?.id, forKey: StarterCity.key(owner))
      Analytics.capture("onboarding_completed", progress.completedProperties, distinctId: owner)
      onFinished(finale)
      UserDefaults.standard.removeObject(forKey: WelcomeHandoff.progressKey(account))
    } catch { errorKey = "errors.tryAgain" }
  }
}

struct OnboardingAnswers: Equatable {
  let plan: FirstPlan
  let saved: Bool
  var offerInvite = false
}

private struct OnboardingAllSet: View {
  let answers: OnboardingAnswers
  let done: () -> Void
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @State private var invite: InviteState?
  @State private var redeemClock = Date.now
  @State private var redeeming = false
  @State private var inviting = false
  @State private var offered = false

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 14) {
        HStack(spacing: 10) {
          Text(copy("onboardingAllSet.title")).firstRunTitle()
          Image(systemName: "sparkles").font(.title.bold()).foregroundStyle(Color("AccentColor"))
            .background { OnboardingConfetti(besideTitle: true) }
            .accessibilityHidden(true)
        }
        FirstPlanCard(plan: answers.plan, interactive: true)
        if answers.saved {
          Text(copy("onboardingAllSet.reading")).font(.footnote).foregroundStyle(palette.muted)
        }
      }.frame(maxWidth: .infinity, alignment: .leading).padding(ShelvrStyle.Space.focus)
    }
    .background(palette.background.ignoresSafeArea())
    .foregroundStyle(palette.foreground)
    .safeAreaInset(edge: .bottom) {
      VStack(spacing: 0) {
        Button(copy("onboardingAllSet.open"), action: done)
          .buttonStyle(ShelvrPrimaryStyle())
        if invite?.canRedeem(at: redeemClock) == true {
          Button { redeeming = true } label: {
            Text(copy("friendInvite.redeemRow")).font(.subheadline).foregroundStyle(palette.muted)
              .frame(maxWidth: .infinity, minHeight: 44)
          }
          .buttonStyle(.plain)
          .accessibilityIdentifier("onboarding-redeem-invite")
        }
      }
      .padding(.horizontal, ShelvrStyle.Space.focus).padding(.vertical, ShelvrStyle.Space.related).background(palette.background)
    }
    .sheet(isPresented: $redeeming) { RedeemInviteSheet().paletteSheet() }
    .sheet(isPresented: $inviting) {
      if let invite { FriendInviteSheet(state: invite, plan: answers.plan).paletteSheet() }
    }
    .onChange(of: invite == nil, initial: true) {
      if invite == nil { inviting = false } else if answers.offerInvite, !offered { offered = true; inviting = true }
    }
    .task(id: invite?.redeemUntil) {
      while true {
        let now = Date.now
        redeemClock = now
        guard let wait = invite?.secondsUntilRedeemCloses(at: now) else { return }
        do { try await Task.sleep(for: .seconds(wait)) } catch { return }
      }
    }
    .task {
      do {
        for try await state in backend.query("invites:getInvite", as: InviteState?.self) { invite = state }
      } catch {}
    }
  }
}
