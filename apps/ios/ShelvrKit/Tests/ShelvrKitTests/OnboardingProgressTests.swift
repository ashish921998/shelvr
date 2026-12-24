import Foundation
import Testing
@testable import ShelvrKit

@Test func backFromSkippedShareResumesThePracticeStep() throws {
  var progress = OnboardingProgress()
  progress.step = .ahaShare
  progress.advance(skipping: true)
  #expect(progress.step == .ahaSpots)
  var restored = try JSONDecoder().decode(OnboardingProgress.self, from: JSONEncoder().encode(progress))
  #expect(restored.demoOperationID == progress.demoOperationID)
  restored.back()
  #expect(restored.step == .ahaShare)
  restored.advance()
  #expect(!restored.skippedShare)
  #expect(restored.step == .ahaSpots)
}

@Test func theForkAsksOnlyQuestionsUsedInThePlan() {
  var progress = OnboardingProgress()
  let shared: [OnboardingProgress.Step] = [.ahaShare, .ahaSpots, .summary]
  progress.choose(goal: "date")
  #expect(progress.steps == [.opener, .goal, .city, .style, .spend] + shared)
  progress.choose(goal: "travel")
  #expect(progress.steps == [.opener, .goal, .city, .party, .focus, .duration] + shared)
  for goal in ["date", "travel"] {
    progress = OnboardingProgress()
    progress.choose(goal: goal)
    for step in progress.steps.dropFirst() {
      progress.advance()
      #expect(progress.step == step)
    }
    for step in progress.steps.dropLast().reversed() {
      progress.back()
      #expect(progress.step == step)
    }
  }
}

@Test func switchingPathsClearsPersonalAnswersAndSkippingReplacesAnAnswer() {
  var progress = OnboardingProgress()
  progress.choose(goal: "travel")
  progress.city = "austin"
  progress.visitedCities = ["lisbon"]
  progress.party = .friends
  progress.focus = .food
  progress.duration = 2
  progress.step = .duration
  progress.advance(skipping: true)
  #expect(progress.duration == nil && progress.step == .ahaShare)
  progress.choose(goal: "date")
  #expect(progress.city == nil && progress.party == nil && progress.focus == nil && progress.visitedCities.isEmpty)
  progress.step = .style
  progress.style = .dinner
  progress.advance(skipping: true)
  #expect(progress.style == nil && progress.step == .spend)
  progress.spend = .extra
  progress.choose(goal: "travel")
  #expect(progress.spend == nil)
}

@Test func aDraftFromTheOldFlowResumesAtTheFork() {
  var passedIt = OnboardingProgress()
  passedIt.step = .savedCount
  passedIt.resume()
  #expect(passedIt.step == .goal && passedIt.goals.isEmpty)

  var everything = OnboardingProgress()
  everything.goals = ["date", "travel", "food"]
  everything.step = .city
  everything.resume()
  #expect(everything.step == .goal && everything.goals.isEmpty)

  var signingIn = OnboardingProgress()
  signingIn.goals = ["date", "food"]
  signingIn.step = .notifications
  signingIn.awaitingAccountAccess = true
  signingIn.viewed = [.opener, .goal]
  signingIn.completed = [.opener, .goal]
  signingIn.resume()
  #expect(signingIn.step == .goal && signingIn.awaitingAccountAccess == nil)
  #expect(signingIn.viewed == [.opener] && signingIn.completed == [.opener])

  var fresh = OnboardingProgress()
  fresh.resume()
  #expect(fresh.step == .opener)

  var stranded = OnboardingProgress()
  stranded.goals = ["date"]
  stranded.step = .been
  stranded.visitedCities = ["paris"]
  stranded.resume()
  #expect(stranded.step == .city && stranded.visitedCities.isEmpty)

  var backedUp = OnboardingProgress()
  backedUp.goals = ["date"]
  backedUp.step = .goal
  backedUp.visitedCities = ["paris"]
  backedUp.resume()
  #expect(backedUp.step == .goal && backedUp.visitedCities.isEmpty)

  var unanswered = OnboardingProgress()
  unanswered.step = .goal
  unanswered.viewed = [.opener, .goal]
  unanswered.resume()
  #expect(unanswered.step == .goal && unanswered.viewed == [.opener, .goal])

  var onTrack = OnboardingProgress()
  onTrack.goals = ["travel"]
  onTrack.step = .been
  onTrack.resume()
  #expect(onTrack.step == .city && onTrack.goals == ["travel"])
}

@Test(arguments: ["date", "travel"])
func chartDraftResumesAtCityUnlessAlreadyAnsweredOrSkipped(goal: String) {
  var progress = OnboardingProgress()
  progress.choose(goal: goal)
  progress.step = .chart
  progress.completed = [.opener, .goal]
  progress.resume()
  #expect(progress.step == .city)
  progress.completed?.insert(.city)
  progress.advance(skipping: true)
  #expect(progress.step == (goal == "date" ? .style : .party))
  progress.step = .chart
  progress.resume()
  #expect(progress.step == .ahaShare && progress.city == nil)
}

@Test func anOldDateDraftPastTheCityQuestionKeepsItsCities() {
  var answered = OnboardingProgress()
  answered.goals = ["date"]
  answered.step = .chart
  answered.city = "paris"
  answered.visitedCities = ["paris", "lisbon"]
  answered.resume()
  #expect(answered.step == .ahaShare && answered.visitedCities == ["paris", "lisbon"])

  var signingIn = OnboardingProgress()
  signingIn.goals = ["date"]
  signingIn.step = .notifications
  signingIn.visitedCities = ["paris"]
  signingIn.resume()
  #expect(signingIn.visitedCities == ["paris"])

  signingIn.step = .goal
  signingIn.choose(goal: "travel")
  signingIn.choose(goal: "date")
  #expect(signingIn.visitedCities.isEmpty)
}

@Test func skippingTheForkTakesTheDatePath() {
  var progress = OnboardingProgress()
  progress.step = .goal
  progress.advance(skipping: true)
  #expect(progress.goals == ["date"] && progress.step == .city)
}

@Test func replayPreservesTheOtherPendingWriteInEitherOrder() throws {
  let url = try #require(URL(string: "https://example.com/reel"))
  let original = OnboardingHandoff(cities: ["lisbon"], url: url, operation: "link:fixture", space: nil)
  let afterStamp = try #require(original.remaining(afterStamps: true))
  #expect(afterStamp.url == url && afterStamp.operation == original.operation)
  #expect(afterStamp.remaining(afterStamps: false) == nil)
  let afterSave = try #require(original.remaining(afterStamps: false))
  #expect(afterSave.cities == original.cities && afterSave.url == nil)
  #expect(afterSave.remaining(afterStamps: true) == nil)
}

@Test func practiceReelUsesAnAvailableFreeSaveOrWaitsForAccess() {
  #expect(OnboardingHandoff.canSave(pro: false, freeOpen: true, remaining: 1))
  #expect(!OnboardingHandoff.canSave(pro: false, freeOpen: true, remaining: 0))
  #expect(!OnboardingHandoff.canSave(pro: false, freeOpen: false, remaining: 1))
  #expect(OnboardingHandoff.canSave(pro: true, freeOpen: false, remaining: 0))
}

@Test func aWelcomeDraftFollowsOnlyTheNewAccountThatFinishedTheQuestions() throws {
  let suite = UUID().uuidString
  let defaults = try #require(UserDefaults(suiteName: suite))
  defer { defaults.removePersistentDomain(forName: suite) }
  var progress = OnboardingProgress()
  progress.choose(goal: "travel")
  progress.city = "lisbon"
  progress.party = .family
  progress.duration = 3
  progress.focus = .food
  progress.step = .summary
  progress.awaitingAccountAccess = true
  let data = try JSONEncoder().encode(progress)
  defaults.set(data, forKey: WelcomeHandoff.progressKey(nil))
  WelcomeHandoff.apply(.afterQuestions, to: "chosen", defaults: defaults)
  let stored = try #require(defaults.data(forKey: WelcomeHandoff.progressKey("chosen")))
  let resumed = try JSONDecoder().decode(OnboardingProgress.self, from: stored)
  #expect(FirstPlan(resumed) == FirstPlan(progress))
  try FirstPlan(resumed).keep(for: "chosen", defaults: defaults)
  #expect(FirstPlan.kept(for: "chosen", defaults: defaults) == FirstPlan(progress))
  #expect(FirstPlan.kept(for: "other", defaults: defaults) == nil)
  #expect(resumed.city == "lisbon" && resumed.awaitingAccountAccess == true)
  #expect(defaults.data(forKey: WelcomeHandoff.progressKey(nil)) == nil)
  #expect(defaults.data(forKey: WelcomeHandoff.progressKey("other")) == nil)
  #expect(!defaults.bool(forKey: "swift.onboarded.chosen"))
}

@Test func existingAccountSignInSkipsQuestionsWithoutClaimingAnotherAccountsDraft() throws {
  let suite = UUID().uuidString
  let defaults = try #require(UserDefaults(suiteName: suite))
  defer { defaults.removePersistentDomain(forName: suite) }
  for account: String? in [nil, "chosen", "other"] {
    defaults.set(Data([1]), forKey: WelcomeHandoff.progressKey(account))
  }
  WelcomeHandoff.apply(.existing, to: "chosen", defaults: defaults)
  #expect(defaults.bool(forKey: "swift.onboarded.chosen") && defaults.bool(forKey: WelcomeHandoff.finishedKey))
  #expect(defaults.data(forKey: WelcomeHandoff.progressKey("chosen")) == nil)
  #expect(defaults.data(forKey: WelcomeHandoff.progressKey(nil)) == nil)
  #expect(defaults.data(forKey: WelcomeHandoff.progressKey("other")) == Data([1]))
  defaults.set(Data([2]), forKey: WelcomeHandoff.progressKey(nil))
  WelcomeHandoff.apply(.afterQuestions, to: "chosen", defaults: defaults)
  #expect(defaults.data(forKey: WelcomeHandoff.progressKey("chosen")) == nil)
}

@Test func aRestoredLoginConsumesOnlyTheWelcomeChoiceForItsVerifiedSession() throws {
  let suite = UUID().uuidString
  let before = try #require(UserDefaults(suiteName: suite))
  defer { before.removePersistentDomain(forName: suite) }
  let after = try #require(UserDefaults(suiteName: suite))
  let draft = WelcomeHandoff.progressKey(nil)
  before.set(Data([1]), forKey: draft)
  WelcomeHandoff.stage(.afterQuestions, subject: "a|old", defaults: before)
  WelcomeHandoff.consume(subject: "a|different", account: "a", defaults: after)
  #expect(after.data(forKey: WelcomeHandoff.progressKey("a")) == nil)
  #expect(after.data(forKey: draft) == Data([1]))
  WelcomeHandoff.stage(.afterQuestions, subject: "b|new", defaults: before)
  WelcomeHandoff.consume(subject: "b|new", account: "b", defaults: after)
  #expect(after.data(forKey: WelcomeHandoff.progressKey("b")) == Data([1]))
  after.set(Data([2]), forKey: draft)
  WelcomeHandoff.consume(subject: "b|new", account: "b", defaults: after)
  #expect(after.data(forKey: draft) == Data([2]))
  WelcomeHandoff.stage(.existing, subject: "a|returning", defaults: before)
  WelcomeHandoff.consume(subject: "a|returning", account: "a", defaults: after)
  #expect(after.bool(forKey: "swift.onboarded.a"))
}

@Test func signingInFromACompletedInstallKeepsOnboardingScopedToTheAccount() throws {
  let suite = UUID().uuidString
  let defaults = try #require(UserDefaults(suiteName: suite))
  defer { defaults.removePersistentDomain(forName: suite) }
  defaults.set(true, forKey: WelcomeHandoff.finishedKey)
  defaults.set(true, forKey: "swift.onboarded.returning")
  defaults.set(Data([1]), forKey: WelcomeHandoff.progressKey("new"))
  for account in ["returning", "new"] {
    WelcomeHandoff.stage(nil, subject: account + "|session", defaults: defaults)
    WelcomeHandoff.consume(subject: account + "|session", account: account, defaults: defaults)
  }
  #expect(defaults.bool(forKey: "swift.onboarded.returning"))
  #expect(!defaults.bool(forKey: "swift.onboarded.new"))
  #expect(defaults.data(forKey: WelcomeHandoff.progressKey("new")) == Data([1]))
}

@Test func completedPropertiesMatchTheExpoEvent() {
  var progress = OnboardingProgress()
  progress.goals = ["food", "travel"]
  progress.savedCount = "TenToFifty"
  progress.city = "lisbon"
  progress.visitedCities = ["paris", "rome"]
  let properties = progress.completedProperties
  #expect(properties["goals"] as? [String] == ["travel", "food"])
  #expect(properties["goal"] as? String == "travel")
  #expect(properties["saved_count"] as? String == "tenToFifty")
  #expect(properties["space_names"] as? [String] == ["Travel", "Restaurants to try"])
  #expect(properties["interests"] as? [String] == ["Travel"])
  #expect(properties["travel_vibes"] as? [String] == [])
  #expect(properties["been_count"] as? Int == 2)
  #expect(properties["sample_city"] as? String == "lisbon")
  #expect(properties["flow_version"] as? Int == 29)
  for goal in ["date", "travel"] {
    progress.choose(goal: goal)
    for (index, step) in progress.steps.enumerated() {
      let event = progress.stepProperties(step)
      #expect(event["flow_version"] as? Int == 29)
      #expect(event["step_index"] as? Int == index)
      #expect(event["step_id"] as? String == (OnboardingProgress.stepIDs[step] ?? step.rawValue))
    }
  }
}

private enum OnboardingReplayTestError: Error { case temporarilyUnavailable }

@Test func onboardingCompletesOnceAfterPersistingForTheCurrentAccount() throws {
  var completion = OnboardingCompletion()
  var writes = 0
  #expect(completion.commit(for: "alice", currentAccount: "bob", save: { writes += 1 }) == nil)
  #expect(throws: OnboardingReplayTestError.self) {
    _ = try completion.commit(for: "alice", currentAccount: "alice") {
      throw OnboardingReplayTestError.temporarilyUnavailable
    }
  }
  #expect(completion.commit(for: "alice", currentAccount: "alice", save: { writes += 1 }) == "alice")
  #expect(completion.commit(for: "alice", currentAccount: "alice", save: { writes += 1 }) == nil)
  #expect(writes == 1)
}

@MainActor @Test func temporarilyUnavailableAccountsResumeAnUnfinishedStampClaim() async throws {
  let reel = try #require(URL(string: "https://example.com/reel"))
  var pending: OnboardingHandoff? = .init(cities: ["austin", "lisbon"], url: reel, operation: "link:fixture", space: nil)
  var scope = OnboardingStampReplay.Scope.active
  var requests = 0
  var delays: [Int] = []
  var events: [OnboardingStampReplay.Claim] = []

  await OnboardingStampReplay.run(account: "alice", scope: { scope }, pending: { pending }, claim: { cities in
    #expect(cities == ["austin", "lisbon"])
    requests += 1
    if requests == 1 {
      scope = .suspended
      throw OnboardingReplayTestError.temporarilyUnavailable
    }
    return 1
  }, store: { pending = $0 }, record: { events.append($0) }, pause: { delay in
    delays.append(delay)
    if delays.count == 2 { scope = .active }
  })

  #expect(requests == 2)
  #expect(delays == [2, 4])
  #expect(events == [.init(account: "alice", picked: 2, stamped: 1)])
  #expect(pending?.cities == [])
  #expect(pending?.url == reel)
}

@MainActor @Test func aSuccessfulClaimKeepsItsCountThroughASuspensionWithoutMakingASecondRequest() async {
  var pending: OnboardingHandoff? = .init(cities: ["austin"], url: nil, operation: "link:fixture", space: nil)
  var scope = OnboardingStampReplay.Scope.active
  var requests = 0
  var events: [OnboardingStampReplay.Claim] = []

  await OnboardingStampReplay.run(account: "alice", scope: { scope }, pending: { pending }, claim: { _ in
    requests += 1
    scope = .suspended
    return 1
  }, store: { pending = $0 }, record: { events.append($0) }, pause: { _ in
    #expect(events.isEmpty)
    #expect(pending?.cities == ["austin"])
    scope = .active
  })

  #expect(requests == 1)
  #expect(events == [.init(account: "alice", picked: 1, stamped: 1)])
  #expect(pending == nil)
}

@MainActor @Test func aStampResponseFromAnEndedSessionDoesNotClearOrRecordTheHandoff() async {
  let pending = OnboardingHandoff(cities: ["austin"], url: nil, operation: "link:fixture", space: nil)
  var scope = OnboardingStampReplay.Scope.active

  await OnboardingStampReplay.run(account: "alice", scope: { scope }, pending: { pending }, claim: { _ in
    scope = .ended
    return 1
  }, store: { _ in Issue.record("Ended session must keep the stored handoff") },
    record: { _ in Issue.record("Ended session must not emit a claim event") },
    pause: { _ in Issue.record("Ended session must stop replay") })
}

@Test func changingTheForkAnswerLetsItBeRecordedAgain() {
  var progress = OnboardingProgress()
  progress.choose(goal: "travel")
  progress.completed = [.opener, .goal]
  progress.choose(goal: "travel")
  #expect(progress.completed == [.opener, .goal])
  progress.choose(goal: "date")
  #expect(progress.completed == [.opener] && progress.goals == ["date"])
}

@Test func goalEchoAppearsOnlyAtTheCityQuestion() {
  var progress = OnboardingProgress()
  progress.step = .goal
  progress.choose(goal: "travel")
  progress.advance()
  #expect(progress.payoffKey == "onboardingPayoff.travel")
  progress.advance()
  #expect(progress.payoffKey == nil)
}

@Test(arguments: ["date", "travel"])
func oldDraftsSkipRetiredScreensInBothDirections(goal: String) throws {
  let destinations: [(String, OnboardingProgress.Step)] = [
    ("chart", .ahaShare), ("cityEcho", .ahaShare), ("firstSave", .ahaSpots), ("notifications", .summary),
  ]
  for (old, next) in destinations {
    let draft = #"""
      {"step":"\#(old)","goals":["\#(goal)"],"city":"lisbon","visitedCities":[],"skippedShare":false,
       "demoOperationID":"link:example","viewed":["chart","cityEcho"],"completed":["city"]}
      """#
    var progress = try JSONDecoder().decode(OnboardingProgress.self, from: Data(draft.utf8))
    progress.resume()
    #expect(progress.step == next)
    #expect(progress.city == "lisbon")
    #expect(progress.goals == [goal])
    #expect(progress.demoOperationID == "link:example")
    progress.back()
    #expect(progress.steps.contains(progress.step))
    #expect(progress.step != next)
  }
}

@Test(arguments: [WelcomeHandoff.Purpose.afterQuestions, .existing, nil])
func purchaseFollowsOnlyTheVerifiedWelcomeAccount(purpose: WelcomeHandoff.Purpose?) throws {
  let suite = UUID().uuidString
  let defaults = try #require(UserDefaults(suiteName: suite))
  defer { defaults.removePersistentDomain(forName: suite) }
  var progress = OnboardingProgress()
  progress.step = .summary
  progress.welcomeOffer = .purchased
  progress.welcomeProduct = "annual"
  progress.awaitingAccountAccess = true
  defaults.set(try JSONEncoder().encode(progress), forKey: WelcomeHandoff.progressKey(nil))
  WelcomeHandoff.stage(purpose, subject: "a", defaults: defaults)
  WelcomeHandoff.consume(subject: "b", account: "wrong", defaults: defaults)
  #expect(!defaults.bool(forKey: WelcomeHandoff.purchaseKey("wrong")))
  WelcomeHandoff.stage(purpose, subject: "a", defaults: defaults)
  WelcomeHandoff.consume(subject: "a", account: "right", defaults: defaults)
  #expect(defaults.bool(forKey: WelcomeHandoff.purchaseKey("right")))
  #expect(!WelcomeHandoff.hasPurchasedProduct(account: "right", active: ["promotional"], defaults: defaults))
  #expect(!WelcomeHandoff.hasPurchasedProduct(account: "wrong", active: ["annual"], defaults: defaults))
  #expect(WelcomeHandoff.hasPurchasedProduct(account: "right", active: ["annual"], defaults: defaults))
  defaults.removeObject(forKey: WelcomeHandoff.productKey("right"))
  #expect(!WelcomeHandoff.hasPurchasedProduct(account: "right", active: [], defaults: defaults))
  #expect(WelcomeHandoff.hasPurchasedProduct(account: "right", active: ["weekly"], defaults: defaults))
  #expect(WelcomeHandoff.canSelectBillingAccount("right", defaults: defaults))
  #expect(!WelcomeHandoff.canSelectBillingAccount(nil, defaults: defaults))
  WelcomeHandoff.didLinkPurchase(to: "wrong", defaults: defaults)
  #expect(!WelcomeHandoff.canSelectBillingAccount("wrong", defaults: defaults))
  WelcomeHandoff.didLinkPurchase(to: "right", defaults: defaults)
  #expect(WelcomeHandoff.canSelectBillingAccount("wrong", defaults: defaults))
  #expect(defaults.bool(forKey: "swift.onboarded.right") == (purpose == .existing))
  #expect(defaults.data(forKey: WelcomeHandoff.progressKey(nil)) == nil)
}

@Test func multipleChoicesPersistAndClearWithTheQuestion() throws {
  var progress = OnboardingProgress()
  progress.choose(goal: "date")
  progress.step = .style
  #expect(progress.needsAnswer)
  progress.style = .coffee
  #expect(progress.activities == [.coffee])
  progress.activities.append(.walk)
  progress.activities.removeFirst()
  #expect(progress.style == .walk)
  progress.activities.append(.dessert)
  progress.advance()
  progress.back()
  #expect(progress.activities == [.walk, .dessert])
  progress.choose(goal: "travel")
  #expect(progress.activities.isEmpty)
  progress.step = .focus
  progress.interests = [.food, .sights, .outdoors]
  let draft = try JSONEncoder().encode(progress)
  var restored = try JSONDecoder().decode(OnboardingProgress.self, from: draft)
  restored.resume()
  #expect(restored.interests == [.food, .sights, .outdoors])
  #expect(!restored.needsAnswer)
  restored.advance(skipping: true)
  restored.back()
  #expect(restored.needsAnswer && restored.interests.isEmpty)
}

@Test func durationWheelAcceptsItsDefaultAndRetainsChanges() throws {
  var progress = OnboardingProgress()
  progress.choose(goal: "travel")
  progress.step = .duration
  #expect(!progress.needsAnswer && progress.selectedDays == 3)
  progress.advance()
  #expect(progress.duration == 3 && progress.step == .ahaShare)
  progress.back()
  progress.duration = 15
  var draft = try JSONDecoder().decode(OnboardingProgress.self, from: JSONEncoder().encode(progress))
  draft.resume()
  #expect(draft.selectedDays == 15)
  draft.advance()
  draft.back()
  #expect(draft.selectedDays == 15)
  draft.advance(skipping: true)
  #expect(draft.duration == nil)
}
