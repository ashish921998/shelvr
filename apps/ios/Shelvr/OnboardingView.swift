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

private struct SampleReel: Decodable, Identifiable {
  struct Spot: Decodable { let name: String; let lat, lng: Double }
  let id, creator: String
  let url: URL
  let places: [Spot]

  var coordinates: [CLLocationCoordinate2D] { places.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lng) } }

  var cityKey: String { "tripTeaser.city" + id.split(separator: "-").map { $0.capitalized }.joined() }

  static let all: [Self] = {
    guard let file = Bundle.main.url(forResource: "OnboardingReels", withExtension: "json"),
      let data = try? Data(contentsOf: file), let reels = try? JSONDecoder().decode([Self].self, from: data)
    else { return [] }
    return reels
  }()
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
  @EnvironmentObject private var pushDevice: PushDevice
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
  @State private var cityQuery = ""
  @State private var practiceShare = false
  @State private var carousel = 0
  @State private var carouselHeights: [Int: CGFloat] = [:]
  @State private var openerPages = Set<Int>()
  @State private var completion = OnboardingCompletion()
  @State private var width: CGFloat = 0
  @State private var viewport: CGFloat = 0
  @Environment(\.colorScheme) private var scheme
  @State private var celebrate = false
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
    SampleReel.all.first { $0.id == (progress.city ?? "austin") }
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
              if let errorKey { Text(copy(errorKey)).foregroundStyle(.red) }
            }.frame(maxWidth: .infinity, alignment: .leading).padding(24)
              .onChange(of: progress.step) { autoAdvance?.cancel() }
          }
          .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height in
            if progress.step != .ahaShare { viewport = height }
          }
        }
      }
      .background(palette.background.ignoresSafeArea())
      .foregroundStyle(palette.foreground)
      .overlay {
        if celebrate { OnboardingConfetti(colors: [Color("AccentColor"), palette.primaryText, palette.foreground, Color("AccentColor").opacity(0.5)]) }
      }
      .safeAreaInset(edge: .bottom) {
        if progress.step != .ahaShare {
          VStack(spacing: 0) {
            Button { proceed(skip: false) } label: {
              Text(copy(progress.step == .opener ? "opener.getStarted" :
                progress.step == .notifications ? "onboardingNotify.allow" :
                progress.step == .summary ? (answers.saved ? "onboardingSummary.keep" : "onboardingSummary.keepPreview") : "common.continue"))
                .font(.headline.bold())
                .frame(maxWidth: .infinity, minHeight: progress.step == .opener ? 52 : 56).foregroundStyle(palette.onInk)
                .background(palette.ink, in: Capsule())
            }
            .buttonStyle(FirstRunPillStyle())
            .disabled(busy || (progress.step == .goal && progress.goals.isEmpty) ||
              (progress.step == .savedCount && progress.savedCount == nil) || (progress.step == .been && progress.visitedCities.isEmpty) || (progress.step == .city && progress.city == nil))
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
          .padding(.horizontal, progress.step == .opener ? 16 : 24)
          .padding(.vertical, 8).background(palette.background)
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
        celebrate = false
        entered = Date()
        if progress.viewed?.contains(step) != true {
          progress.viewed = (progress.viewed ?? []).union([step]); persist()
          Analytics.capture("onboarding_step_viewed", stepProperties(step))
        }
      }
      .task {
        if account != nil, progress.awaitingAccountAccess == true {
          busy = true
          await checkAccess(skipped: false)
        } else if progress.step == .notifications,
          await UNUserNotificationCenter.current().notificationSettings().authorizationStatus != .notDetermined {
          progress.step = .carousel; carousel = 2; persist()
        }
      }
      .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
      .task(id: "\(reel?.id ?? "")-\(Int(width))-\(Int(spotsMapHeight))-\(scheme == .dark)-\(mapsDue)") {
        guard let reel, width > 64, mapsDue else { return }
        async let photos = SampleMapPictures.photos(reel.coordinates)
        for (inset, height, badge) in [(48.0, spotsMapHeight, true), (64, 180, false), (48, 180, false)] {
          _ = await SampleMapPictures.picture(reel.coordinates, key: reel.id, size: CGSize(width: width - inset, height: height),
            top: OnboardingSampleMap.top(badge: badge), dark: scheme == .dark)
        }
        _ = await photos
      }
      .sheet(isPresented: $practiceShare) {
        PracticeShareGuide {
          practiceShare = false
          proceed(skip: false)
        }.paletteSheet()
      }
      .sheet(isPresented: $paywall, onDismiss: {
        if purchased || free || unavailable { finish() }
        else if progress.step == .notifications { progress.step = .carousel; carousel = 2; persist() }
      }) {
        BillingSheet(destination: .paywall, placement: "onboarding", goalVariables: goalVariables,
          availabilityChanged: { available in
            unavailable = !available
            if !available { paywall = false }
          }, confirmed: { purchased = true })
      }
    }
  }

  @ViewBuilder private var content: some View {
    switch progress.step {
    case .opener: EmptyView()
    case .savedCount:
      title("onboardingQ.savedTitle")
      ForEach(["Few", "TenToFifty", "FiftyToTwoHundred", "Hundreds", "LostCount"], id: \.self) { count in
        choice(copy("onboardingQ.saved\(count)"), emoji: OnboardingStickers.savedEmoji[count], selected: progress.savedCount == count) {
          progress.savedCount = count; persist()
          autoAdvance?.cancel()
          autoAdvance = Task {
            try? await Task.sleep(for: .milliseconds(250))
            if !Task.isCancelled, progress.step == .savedCount { proceed(skip: false) }
          }
        }
      }
    case .goal:
      title("onboardingQ.forkTitle")
      ForEach(["date", "travel"], id: \.self) { goal in
        pathChoice(goal, selected: progress.goals == [goal]) {
          progress.choose(goal: goal); persist()
          autoAdvance?.cancel()
          autoAdvance = Task {
            try? await Task.sleep(for: .milliseconds(250))
            if !Task.isCancelled, progress.step == .goal { proceed(skip: false) }
          }
        }
      }
      Label(copy("onboardingQ.forkNote"), systemImage: "arrow.triangle.branch")
        .font(.subheadline).foregroundStyle(palette.muted).padding(.top, 4)
    case .been, .city:
      let been = progress.step == .been
      title(been ? "cityStamps.onboardingTitle" :
        progress.goals.contains("travel") && !progress.goals.contains("date") ? "onboardingQ.cityTitleTrip" : "onboardingQ.cityTitleOut")
      Text(copy(been ? "cityStamps.onboardingBody" : "onboardingQ.cityBody"))
      HStack {
          Image(systemName: "magnifyingglass").accessibilityHidden(true)
          TextField(copy("goal.citySearch"), text: $cityQuery).autocorrectionDisabled()
        }.padding(12).background(palette.surface, in: .rect(cornerRadius: 14))
      let cities = SampleReel.all.filter { cityQuery.isEmpty || copy($0.cityKey).localizedStandardContains(cityQuery) ||
        $0.id.replacingOccurrences(of: "-", with: " ").localizedStandardContains(cityQuery) }
      LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: type.isAccessibilitySize ? 1 : 2), spacing: 12) {
        ForEach(cities.sorted { copy($0.cityKey).localizedStandardCompare(copy($1.cityKey)) == .orderedAscending }) { city in
          let selected = been ? progress.visitedCities.contains(city.id) : progress.city == city.id
          cityChoice(city, selected: selected) {
            if been {
              if !progress.visitedCities.insert(city.id).inserted { progress.visitedCities.remove(city.id) }
            } else { progress.city = city.id; proceed(skip: false) }
            persist()
          }
        }
      }
      if been && cities.isEmpty { Text(copy("cityStamps.noMatch")).foregroundStyle(palette.muted) }
      if !been {
        Button(copy(progress.goals.contains("travel") && !progress.goals.contains("date") ? "interests.cityNotSure" : "goal.citySomewhere")) {
          progress.city = nil
          proceed(skip: false)
        }.buttonStyle(.bordered)
      }
    case .chart:
      title("onboardingChart.title")
      let trip = !progress.goals.contains("date") && progress.goals.contains("travel")
      OnboardingRisingChart(
        lost: copy("onboardingChart.lost"),
        goal: copy(progress.goals.contains("date") ? "onboardingChart.goalDate" : trip ? "onboardingChart.goalTrip" : "onboardingChart.goalWeekend"),
        now: copy("onboardingChart.now"),
        when: copy(trip ? "onboardingChart.whenTrip" : "onboardingChart.whenWeekend")
      ) { celebrate = true }
      Text(copy("onboardingChart.body")).font(.body).foregroundStyle(palette.muted).padding(.top, 12)
    case .cityEcho:
      if let reel {
        Text(copy(progress.city == nil ? "onboardingStatement.cityStart" : "onboardingStatement.cityPicked",
          ["city": copy(reel.cityKey)])).font(.largeTitle.bold())
          .frame(minHeight: 280).accessibilityAddTraits(.isHeader)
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
      Text(copy("onboardingStatement.firstSave")).font(.largeTitle.bold())
        .multilineTextAlignment(.center).frame(maxWidth: .infinity, minHeight: 300).accessibilityAddTraits(.isHeader)
    case .ahaSpots:
      if let reel {
        Text(copy("aha.cityPlaces", ["city": copy(reel.cityKey)])).font(.largeTitle.bold())
        sampleMap(reel, badge: copy("aha.addedTo", ["city": copy(reel.cityKey)]), drop: true, height: spotsMapHeight)
        Text(copy("aha.fromReel", ["handle": reel.creator])).font(.footnote)
      }
    case .carousel:
      TabView(selection: $carousel) {
        ForEach(Array(carouselPages.enumerated()), id: \.offset) { index, key in
          ScrollView {
            VStack(alignment: .leading, spacing: 18) {
              title("onboardingCarousel." + key)
              if let reel { featurePreview(key, reel: reel) }
            }.frame(maxWidth: .infinity, alignment: .leading).padding(8)
              .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { carouselHeights[index] = $0 }
          }.tag(index)
        }
      }.tabViewStyle(.page(indexDisplayMode: .never)).frame(height: carouselHeights.values.max() ?? (type.isAccessibilitySize ? 550 : 400))
      PageDots(count: carouselPages.count, page: carousel, palette: palette).frame(maxWidth: .infinity)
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
      if let reel {
        let city = copy(reel.cityKey)
        Text(copy(progress.plansTrip ? "onboardingSummary.titleTrip" : "onboardingSummary.titleDate", ["city": city]))
          .font(.largeTitle.bold()).tracking(-0.6).accessibilityAddTraits(.isHeader)
        Text(copy(answers.saved ? "onboardingSummary.body" : "onboardingSummary.bodyPreview")).foregroundStyle(palette.muted)
        VStack(alignment: .leading, spacing: 0) {
          sampleMap(reel, height: 180)
          OnboardingStickers(answers: answers, city: city).padding(.horizontal, 18).padding(.top, 16)
          VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(reel.places.enumerated()), id: \.offset) { index, place in
              HStack(spacing: 12) {
                Text(String(index + 1)).font(.caption.bold()).foregroundStyle(.black)
                  .frame(width: 24, height: 24).background(Color("AccentColor"), in: Circle())
                Text(place.name).font(.body.weight(.medium))
              }.padding(.vertical, 11)
              if index < reel.places.count - 1 { Divider().overlay(palette.border).padding(.leading, 36) }
            }
          }.padding(.horizontal, 18).padding(.vertical, 8)
        }.frame(maxWidth: .infinity, alignment: .leading)
          .background(palette.surface, in: .rect(cornerRadius: 24))
          .clipShape(.rect(cornerRadius: 24))
          .overlay { RoundedRectangle(cornerRadius: 24).strokeBorder(palette.border) }
        if account == nil, answers.saved {
          Text(copy("onboardingSummary.signIn")).font(.footnote).foregroundStyle(palette.muted)
        }
      }
    }
  }

  private var answers: OnboardingAnswers {
    OnboardingAnswers(reel: reel?.id ?? "austin", trip: progress.plansTrip, savedCount: progress.savedCount,
      been: progress.visitedCities.count, saved: !progress.skippedShare && reel != nil)
  }

  private func payoffLine(_ key: String) -> some View {
    let emoji = key == "onboardingPayoff.travel" ? "✈️" : key == "onboardingPayoff.date" ? "🍷" : key == "onboardingPayoff.been" ? "🛂" :
      OnboardingStickers.savedEmoji[String(key.dropFirst("onboardingPayoff.saved".count))] ?? "✨"
    let text = key == "onboardingPayoff.been" ? copy(key, count: progress.visitedCities.count) : copy(key)
    return HStack(alignment: .firstTextBaseline, spacing: 8) {
      Text(emoji).accessibilityHidden(true)
      Text(text).font(.subheadline.weight(.semibold))
    }
    .padding(.horizontal, 14).padding(.vertical, 9)
    .background(Color("AccentColor").opacity(0.16), in: Capsule())
    .transition(.move(edge: .top).combined(with: .opacity))
  }

  @ViewBuilder private func featurePreview(_ kind: String, reel: SampleReel) -> some View {
    if kind == "map" {
      Label(copy("map.searchPlaceholder"), systemImage: "magnifyingglass").foregroundStyle(palette.muted)
      sampleMap(reel, height: 180)
    } else {
      let stops = Array(reel.places.prefix(kind == "eat" ? 2 : reel.places.count).enumerated())
      let plan = kind == "eat" || kind == "trip"
      VStack(alignment: .leading, spacing: 0) {
        sampleMap(reel, height: 180)
        VStack(alignment: .leading, spacing: 0) {
        HStack {
          Text(copy(kind == "together" ? reel.cityKey : kind == "trip" ? "homePlaces.planTrip" : "homePlaces.planDate"))
            .font(.title3.bold())
          Spacer()
          if kind == "together" {
            Label(copy("sharedLists.invite"), systemImage: "person.badge.plus").font(.footnote.bold())
              .padding(.horizontal, 12).frame(minHeight: 32).background(palette.well, in: Capsule())
          }
        }.padding(.bottom, 6)
        ForEach(stops, id: \.offset) { index, place in
          HStack(spacing: 12) {
            Text(String(index + 1)).font(.caption.bold()).foregroundStyle(.black)
              .frame(width: 24, height: 24).background(Color("AccentColor"), in: Circle())
            Text(place.name).font(.body.weight(.medium))
          }.padding(.vertical, 11)
          if index < stops.count - 1 { Divider().overlay(palette.border).padding(.leading, 36) }
        }
        if plan {
          Label(copy(kind == "eat" ? "datePlan.send" : "common.share"), systemImage: "square.and.arrow.up")
            .font(.subheadline.bold()).foregroundStyle(palette.onInk)
            .frame(maxWidth: .infinity, minHeight: 44).background(palette.ink, in: Capsule()).padding(.top, 10)
        }
        }.padding(18)
      }.frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.surface, in: .rect(cornerRadius: 24))
        .clipShape(.rect(cornerRadius: 24))
        .overlay { RoundedRectangle(cornerRadius: 24).strokeBorder(palette.border) }
    }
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
    Text(copy(key)).font(.largeTitle.bold())
      .tracking(-0.6).accessibilityAddTraits(.isHeader)
  }

  private func cityChoice(_ city: SampleReel, selected: Bool, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Text(copy(city.cityKey)).font(.headline.bold())
        .foregroundStyle(.white).shadow(radius: 2).padding(12)
        .frame(maxWidth: .infinity, minHeight: type.isAccessibilitySize ? 116 : 100, alignment: .bottomLeading)
        .background {
          GeometryReader { geometry in
            FirstRunPicture(name: "library-city-" + city.id, ext: "jpg").scaledToFill()
              .frame(width: geometry.size.width, height: geometry.size.height).clipped().accessibilityHidden(true)
          }.overlay { LinearGradient(colors: [.clear, .black.opacity(0.68)], startPoint: .center, endPoint: .bottom) }
        }
        .background(palette.muted)
        .overlay(alignment: .topTrailing) {
          if selected { Image(systemName: "checkmark.circle.fill").symbolRenderingMode(.palette)
            .foregroundStyle(Color.black, Color("AccentColor")).padding(8).accessibilityHidden(true) }
        }.clipShape(.rect(cornerRadius: 14))
        .overlay { RoundedRectangle(cornerRadius: 14).strokeBorder(selected ? Color("AccentColor") : palette.border, lineWidth: selected ? 3 : 1) }
        .contentShape(Rectangle())
    }.buttonStyle(.plain).accessibilityAddTraits(selected ? .isSelected : [])
  }

  private var carouselPages: [String] { [progress.plansTrip ? "trip" : "eat", "together", "map"] }

  private func pathChoice(_ goal: String, selected: Bool, action: @escaping () -> Void) -> some View {
    let key = "onboardingQ.goal" + goal.capitalized
    return Button(action: action) {
      HStack(spacing: 16) {
        Text(goal == "date" ? "🍷" : "✈️").font(.system(size: 40)).accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 4) {
          Text(copy(key)).font(.title2.bold())
          Text(copy(key + "Body")).font(.subheadline).foregroundStyle(palette.muted)
        }
        Spacer(minLength: 0)
        Image(systemName: selected ? "checkmark.circle.fill" : "chevron.right").font(.title3)
          .foregroundStyle(selected ? palette.primaryText : palette.muted).accessibilityHidden(true)
      }.padding(18).frame(maxWidth: .infinity, minHeight: 104, alignment: .leading)
        .background(selected ? Color("AccentColor").opacity(0.13) : palette.surface, in: .rect(cornerRadius: 20))
        .overlay { RoundedRectangle(cornerRadius: 20).strokeBorder(selected ? palette.primaryText : palette.border, lineWidth: 1.5) }
        .contentShape(Rectangle())
    }.buttonStyle(.plain).accessibilityAddTraits(selected ? .isSelected : [])
  }

  private func choice(_ text: String, emoji: String? = nil, detail: String? = nil, selected: Bool, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      HStack(spacing: 12) {
        if let emoji { Text(emoji).font(.title2).accessibilityHidden(true) }
        VStack(alignment: .leading, spacing: 3) {
          Text(text).font(.headline.bold())
          if let detail { Text(detail).font(.subheadline).foregroundStyle(palette.muted) }
        }
        Spacer()
        Image(systemName: selected ? "checkmark.circle.fill" : "circle").foregroundStyle(selected ? palette.primaryText : palette.muted)
      }.padding(13).frame(minHeight: 54).background(selected ? Color("AccentColor").opacity(0.13) : palette.surface, in: .rect(cornerRadius: 16))
        .overlay { RoundedRectangle(cornerRadius: 16).strokeBorder(selected ? palette.primaryText : palette.border, lineWidth: 1.5) }
    }.buttonStyle(.plain).accessibilityAddTraits(selected ? .isSelected : [])
  }

  private func persist() {
    if let data = try? JSONEncoder().encode(progress) {
      UserDefaults.standard.set(data, forKey: WelcomeHandoff.progressKey(account))
    }
  }

  private func stepProperties(_ step: OnboardingProgress.Step) -> [String: Any] {
    ["step_id": OnboardingProgress.stepIDs[step] ?? step.rawValue, "step_index": OnboardingProgress.Step.allCases.firstIndex(of: step) ?? 0,
      "flow_version": OnboardingProgress.flowVersion]
  }

  private func recordCompletion(skipped skip: Bool) {
    if progress.completed?.contains(progress.step) != true {
      progress.completed = (progress.completed ?? []).union([progress.step]); persist()
      var properties = stepProperties(progress.step)
      properties["skipped"] = skip
      if progress.step == .goal, let goal = progress.goals.first { properties["goal"] = goal }
      properties["duration_ms"] = max(0, Int(Date().timeIntervalSince(entered) * 1000))
      Analytics.capture("onboarding_step_completed", properties)
    }
  }

  private func proceed(skip: Bool) {
    guard !busy else { return }
    errorKey = nil
    if progress.step == .carousel, !skip, carousel < 2 { carousel += 1; return }
    if progress.step == .notifications {
      busy = true
      Task {
        let granted = skip ? false : (try? await pushDevice.requestAuthorization()) == true
        Analytics.capture("onboarding_notifications", ["action": skip ? "skip" : "allow", "granted": granted])
        if granted { pushDevice.retryEnrollment() }
        recordCompletion(skipped: skip); progress.advance(); persist(); busy = false
      }
    } else if progress.step == .summary {
      busy = true
      Task { await checkAccess(skipped: skip) }
    } else if progress.step == .carousel {
      busy = true
      Task {
        let settings = await UNUserNotificationCenter.current().notificationSettings()
        recordCompletion(skipped: skip)
        if settings.authorizationStatus == .notDetermined { progress.advance() } else { progress.step = .summary }
        persist(); busy = false
      }
    } else {
      if progress.step == .ahaSpots { carousel = 0 }
      recordCompletion(skipped: skip); progress.advance(skipping: skip); persist()
    }
  }

  private func goBack() {
    guard progress.step == .summary else { progress.back(); persist(); return }
    busy = true
    Task {
      let status = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
      progress.back(notificationsAnswered: status != .notDetermined)
      if progress.step == .carousel { carousel = carouselPages.count - 1 }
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
    guard let goal = ["date", "travel", "food"].first(where: progress.goals.contains) else { return [:] }
    let cityName = progress.city.flatMap { id in SampleReel.all.first { $0.id == id } }.map { copy($0.cityKey) }
    var values = ["goal": goal, "goal_city": progress.city ?? ""]
    for (key, suffix) in [
      ("goal_headline", "Headline"), ("goal_subline", "Subline"), ("goal_photo_tag", "PhotoTag"),
      ("goal_answer_1", "AnswerOne"), ("goal_answer_2", "AnswerTwo"), ("goal_today", "Today"),
      ("goal_plan_title", "PlanTitle"), ("goal_benefit_title", "BenefitTitle"), ("goal_benefit_body", "BenefitBody")
    ] {
      let noCity = cityName == nil && ((goal == "travel" && ["Headline", "Today", "PlanTitle"].contains(suffix))
        || (goal == "food" && suffix == "Today"))
      let label = "paywallGoal." + goal + suffix + (noCity ? "NoCity" : "")
      values[key] = cityName == nil && suffix == "AnswerTwo" ? "" : copy(label, ["city": cityName ?? ""])
    }
    if !progress.visitedCities.isEmpty {
      values["goal_headline"] = copy("passport.paywallHeadline", count: progress.visitedCities.count)
    }
    return values
  }

  private func finish() {
    guard let account else { return }
    let finale = answers
    let entry = OnboardingHandoff(cities: progress.visitedCities.sorted(), url: progress.skippedShare ? nil : reel?.url,
      operation: progress.demoOperationID, space: nil)
    do {
      guard let owner = try completion.commit(for: account, currentAccount: backend.userID, save: { try entry.save(account) }) else { return }
      Analytics.capture("onboarding_completed", progress.completedProperties, distinctId: owner)
      onFinished(finale)
      UserDefaults.standard.removeObject(forKey: WelcomeHandoff.progressKey(account))
    } catch { errorKey = "errors.tryAgain" }
  }
}

struct OnboardingAnswers: Equatable {
  let reel: String
  let trip: Bool
  let savedCount: String?
  let been: Int
  let saved: Bool
}

struct OnboardingStickers: View {
  static let savedEmoji = ["Few": "🌱", "TenToFifty": "📌", "FiftyToTwoHundred": "🗂️", "Hundreds": "🏔️", "LostCount": "🌀"]
  let answers: OnboardingAnswers
  let city: String
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette

  private var items: [(emoji: String, text: String)] {
    var items = [(answers.trip ? "✈️" : "🍷", copy(answers.trip ? "onboardingQ.goalTravel" : "onboardingQ.goalDate")), ("📍", city)]
    if let count = answers.savedCount { items.append((Self.savedEmoji[count] ?? "📌", copy("onboardingSticker.saved\(count)"))) }
    if answers.been > 0 { items.append(("🛂", copy("onboardingSticker.been", count: answers.been))) }
    return items
  }

  var body: some View {
    TripChipFlow(spacing: 8) {
      ForEach(Array(items.enumerated()), id: \.offset) { index, item in
        HStack(spacing: 6) {
          Text(item.emoji)
          Text(item.text).font(.subheadline.bold())
        }
        .padding(.horizontal, 12).padding(.vertical, 7)
        .background(palette.background, in: Capsule())
        .overlay { Capsule().strokeBorder(palette.border) }
        .shadow(color: .black.opacity(0.08), radius: 2, y: 1)
        .rotationEffect(.degrees([-2.5, 1.5, -1, 2][index % 4]))
      }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(items.map(\.text).formatted(.list(type: .and)))
  }
}

private struct OnboardingAllSet: View {
  let answers: OnboardingAnswers
  let done: () -> Void
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette

  var body: some View {
    let reel = SampleReel.all.first { $0.id == answers.reel }
    let city = reel.map { copy($0.cityKey) } ?? ""
    ScrollView {
      VStack(alignment: .leading, spacing: 14) {
        Text(copy("onboardingAllSet.title")).font(.largeTitle.bold()).tracking(-0.6).accessibilityAddTraits(.isHeader)
        Text(copy(!answers.saved ? "onboardingAllSet.bodyShare" : answers.trip ? "onboardingAllSet.bodyTrip" : "onboardingAllSet.bodyDate",
          ["city": city])).font(.title3).foregroundStyle(palette.muted)
        if let reel, answers.saved {
          OnboardingSampleMap(key: reel.id, names: reel.places.map(\.name), places: reel.coordinates,
            badge: copy("aha.addedTo", ["city": city]), drop: true, height: 340)
        }
        OnboardingStickers(answers: answers, city: city).padding(.top, 4)
        if answers.saved {
          Text(copy("onboardingAllSet.reading")).font(.footnote).foregroundStyle(palette.muted)
        }
      }.frame(maxWidth: .infinity, alignment: .leading).padding(24)
    }
    .background(palette.background.ignoresSafeArea())
    .foregroundStyle(palette.foreground)
    .overlay { OnboardingConfetti(colors: [Color("AccentColor"), palette.primaryText, palette.foreground, Color("AccentColor").opacity(0.5)]) }
    .safeAreaInset(edge: .bottom) {
      Button(action: done) {
        Text(copy("onboardingAllSet.open")).font(.headline.bold())
          .frame(maxWidth: .infinity, minHeight: 56).foregroundStyle(palette.onInk)
          .background(palette.ink, in: Capsule())
      }
      .buttonStyle(FirstRunPillStyle())
      .padding(.horizontal, 24).padding(.vertical, 8).background(palette.background)
    }
  }
}
