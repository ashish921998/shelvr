import Foundation

public struct OnboardingProgress: Codable, Sendable {
  public enum Step: String, CaseIterable, Codable, Sendable {
    case opener, goal, savedCount, been, chart, city, cityEcho, ahaShare, firstSave, ahaSpots, carousel, notifications, summary
  }

  public static let flowVersion = 27
  public static let stepIDs: [Step: String] = [
    .opener: "opener", .savedCount: "saved_count", .goal: "goal", .been: "been_cities", .chart: "progress_chart",
    .city: "city", .cityEcho: "city_echo", .ahaShare: "aha_share", .firstSave: "first_save", .ahaSpots: "aha_spots",
    .carousel: "carousel", .notifications: "notification_ask", .summary: "summary"]

  public var awaitingAccountAccess: Bool?
  public var viewed: Set<Step>?
  public var completed: Set<Step>?
  public var step: Step = .opener
  public var savedCount: String?
  public var goals: Set<String> = []
  public var visitedCities: Set<String> = []
  public var city: String?
  public var skippedShare = false
  public var demoOperationID = "link:" + UUID().uuidString

  public init() {}

  public var plansTrip: Bool { goals.contains("travel") && !goals.contains("date") }

  public var steps: [Step] { Step.allCases.filter { $0 != .been || plansTrip } }

  public var payoffKey: String? {
    guard let index = steps.firstIndex(of: step), index > 0 else { return nil }
    switch steps[index - 1] {
    case .goal: return goals.count == 1 ? goals.first.map { "onboardingPayoff." + $0 } : nil
    case .savedCount: return savedCount.map { "onboardingPayoff.saved" + $0 }
    case .been: return visitedCities.isEmpty ? nil : "onboardingPayoff.been"
    default: return nil
    }
  }

  public mutating func resume() {
    if goals == ["date"] || goals == ["travel"] {
      let all = Step.allCases
      if !plansTrip, let at = all.firstIndex(of: step), let been = all.firstIndex(of: .been), at <= been { visitedCities = [] }
      guard !steps.contains(step), let next = neighbor(1) else { return }
      step = next
    } else if !goals.isEmpty || (step != .opener && step != .goal) {
      goals = []
      awaitingAccountAccess = nil
      viewed?.remove(.goal)
      completed?.remove(.goal)
      if step != .opener { step = .goal }
    }
  }

  public mutating func choose(goal: String) {
    if goals != [goal] { completed?.remove(.goal) }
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
      default: break
      }
    }
    if step == .ahaShare {
      skippedShare = skipping
      step = skipping ? .ahaSpots : .firstSave
    } else if let next = neighbor(1) { step = next }
  }

  public mutating func back(notificationsAnswered: Bool = false) {
    if step == .ahaSpots, skippedShare { step = .ahaShare }
    else if step == .summary, notificationsAnswered { step = .carousel }
    else if let previous = neighbor(-1) { step = previous }
  }

  private func neighbor(_ offset: Int) -> Step? {
    let all = Step.allCases
    guard var index = all.firstIndex(of: step) else { return nil }
    repeat { index += offset } while all.indices.contains(index) && !steps.contains(all[index])
    return all.indices.contains(index) ? all[index] : nil
  }

  public var completedProperties: [String: Any] {
    let goalOrder = ["date", "travel", "food"].filter(goals.contains)
    let spaces = goalOrder.map { ["date": "Date nights", "travel": "Travel", "food": "Restaurants to try"][$0] ?? "" }
    return [
      "save_pileup": [String](), "interests": spaces.filter { $0 == "Travel" }, "travel_vibes": spaces.filter { $0 == "Date nights" },
      "sample_city": city.map { $0 as Any } ?? NSNull(), "goal": goalOrder.first.map { $0 as Any } ?? NSNull(), "goals": goalOrder,
      "saved_count": savedCount.map { $0.prefix(1).lowercased() + String($0.dropFirst()) as Any } ?? NSNull(),
      "been_count": visitedCities.count, "space_count": spaces.count, "space_names": spaces, "custom_space_count": 0,
      "$set": ["save_pileup": [String]()]]
  }
}
