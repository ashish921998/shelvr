import Foundation

public struct OnboardingProgress: Codable, Sendable {
  public enum Step: String, CaseIterable, Codable, Sendable {
    case opener, goal, savedCount, been, city, party, style, spend, focus, duration, chart, cityEcho, ahaShare, firstSave, ahaSpots, carousel, notifications, summary
  }

  public static let flowVersion = 28
  public static let stepIDs: [Step: String] = [
    .opener: "opener", .savedCount: "saved_count", .goal: "goal", .been: "been_cities", .chart: "progress_chart",
    .city: "city", .cityEcho: "city_echo", .ahaShare: "aha_share", .firstSave: "first_save", .ahaSpots: "aha_spots",
    .carousel: "carousel", .notifications: "notification_ask", .summary: "summary"]

  public var awaitingAccountAccess: Bool?
  public var viewed: Set<Step>?
  public var completed: Set<Step>?
  public var step: Step = .opener
  public var style: FirstPlan.Style?
  public var spend: FirstPlan.Spend?
  public var party: FirstPlan.Party?
  public var focus: FirstPlan.Focus?
  public var duration: Int?
  public var savedCount: String?
  public var goals: Set<String> = []
  public var visitedCities: Set<String> = []
  public var city: String?
  public var skippedShare = false
  public var demoOperationID = "link:" + UUID().uuidString

  public init() {}

  public var plansTrip: Bool { goals.contains("travel") && !goals.contains("date") }

  public var steps: [Step] {
    Step.allCases.filter { step in
      switch step {
      case .savedCount, .been, .carousel: false
      case .style, .spend: !plansTrip
      case .party, .focus, .duration: plansTrip
      default: true
      }
    }
  }

  public var needsAnswer: Bool {
    switch step {
    case .goal: goals.isEmpty
    case .city: city == nil
    case .style: style == nil
    case .spend: spend == nil
    case .party: party == nil
    case .focus: focus == nil
    case .duration: duration == nil
    default: false
    }
  }

  public var payoffKey: String? {
    guard step == .city, goals.count == 1 else { return nil }
    return goals.first.map { "onboardingPayoff." + $0 }
  }

  public mutating func resume() {
    if goals == ["date"] || goals == ["travel"] {
      let all = Step.allCases
      if !plansTrip, let at = all.firstIndex(of: step), let been = all.firstIndex(of: .been), at <= been { visitedCities = [] }
      if step == .chart, city == nil, completed?.contains(.city) != true {
        step = .city
      } else if !steps.contains(step), let next = neighbor(1) {
        step = next
      }
    } else if !goals.isEmpty || (step != .opener && step != .goal) {
      goals = []
      awaitingAccountAccess = nil
      viewed?.remove(.goal)
      completed?.remove(.goal)
      if step != .opener { step = .goal }
    }
  }

  public mutating func choose(goal: String) {
    if goals != [goal] {
      completed = completed?.intersection([.opener])
      viewed = viewed?.intersection([.opener, .goal])
      style = nil
      spend = nil
      party = nil
      focus = nil
      duration = nil
      city = nil
    }
    goals = [goal]
    if !plansTrip { visitedCities = [] }
  }

  public mutating func advance(skipping: Bool = false) {
    if skipping {
      switch step {
      case .goal: choose(goal: "date")
      case .savedCount: savedCount = nil
      case .been: visitedCities = []
      case .city: city = nil
      case .style: style = nil
      case .spend: spend = nil
      case .party: party = nil
      case .focus: focus = nil
      case .duration: duration = nil
      default: break
      }
    }
    if step == .ahaShare {
      skippedShare = skipping
      step = skipping ? .ahaSpots : .firstSave
    } else if let next = neighbor(1) { step = next }
  }

  public mutating func back(notificationsAnswered: Bool = false) {
    awaitingAccountAccess = nil
    if step == .ahaSpots, skippedShare { step = .ahaShare }
    else if step == .summary, notificationsAnswered { step = .ahaSpots }
    else if let previous = neighbor(-1) { step = previous }
  }

  private func neighbor(_ offset: Int) -> Step? {
    let all = Step.allCases
    guard var index = all.firstIndex(of: step) else { return nil }
    repeat { index += offset } while all.indices.contains(index) && !steps.contains(all[index])
    return all.indices.contains(index) ? all[index] : nil
  }

  public func stepProperties(_ step: Step) -> [String: Any] {
    ["step_id": Self.stepIDs[step] ?? step.rawValue, "step_index": steps.firstIndex(of: step) ?? 0,
      "flow_version": Self.flowVersion]
  }

  public var completedProperties: [String: Any] {
    let goalOrder = ["date", "travel", "food"].filter(goals.contains)
    let spaces = goalOrder.map { ["date": "Date nights", "travel": "Travel", "food": "Restaurants to try"][$0] ?? "" }
    return [
      "flow_version": Self.flowVersion, "save_pileup": [String](), "interests": spaces.filter { $0 == "Travel" }, "travel_vibes": spaces.filter { $0 == "Date nights" },
      "sample_city": city.map { $0 as Any } ?? NSNull(), "goal": goalOrder.first.map { $0 as Any } ?? NSNull(), "goals": goalOrder,
      "saved_count": savedCount.map { $0.prefix(1).lowercased() + String($0.dropFirst()) as Any } ?? NSNull(),
      "been_count": visitedCities.count, "space_count": spaces.count, "space_names": spaces, "custom_space_count": 0,
      "$set": ["save_pileup": [String]()]]
  }
}
