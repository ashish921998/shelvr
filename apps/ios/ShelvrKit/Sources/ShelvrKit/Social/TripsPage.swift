import Combine
import ConvexMobile
import Foundation

public struct TripsPage: Decodable {
  public struct Trip: Decodable, Identifiable {
    public let _id, city: String
    public let name, cover, startDate: String?
    public let dayCount, stopCount: Int
    public var id: String { _id }
    public var days: ClosedRange<PlanDay>? { PlanDay.span(from: startDate, count: dayCount) }
  }
  public let page: [Trip]
  public let continueCursor: String
  public let isDone: Bool

  public func newTrips(after seen: Set<String>) -> [Trip] {
    var ids = seen
    return page.filter { ids.insert($0.id).inserted }
  }
}

extension Array where Element == TripsPage.Trip {
  public func nextTripFirst(today: PlanDay = .today()) -> [TripsPage.Trip] {
    let upcoming = enumerated().compactMap { index, trip in
      trip.days.flatMap { $0.upperBound >= today ? (index, $0.lowerBound) : nil }
    }
    guard let next = upcoming.min(by: { $0.1 < $1.1 })?.0 else { return self }
    var list = self
    list.insert(list.remove(at: next), at: 0)
    return list
  }
}

extension Backend {
  public func tripsPage(after cursor: String?, live: Bool = false) -> some AsyncSequence<TripsPage, any Error> {
    let options: [String: ConvexEncodable?] = ["numItems": 20.0, "cursor": cursor]
    return query("tripPlannerData:listTripPlans", with: ["paginationOpts": options], as: TripsPage.self, live: live)
  }

  public func deleteTrip(_ id: String) async throws {
    try await client.mutation("tripPlannerData:deleteTripPlan", with: ["tripId": id])
  }
}
