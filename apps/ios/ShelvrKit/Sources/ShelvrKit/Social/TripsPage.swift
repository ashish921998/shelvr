import Combine
import ConvexMobile
import Foundation

public struct TripsPage: Decodable {
  public struct Trip: Decodable, Identifiable {
    public let _id, city: String
    public let name, cover, startDate: String?
    public let dayCount, stopCount: Int
    public var id: String { _id }
  }
  public let page: [Trip]
  public let continueCursor: String
  public let isDone: Bool

  public func newTrips(after seen: Set<String>) -> [Trip] {
    var ids = seen
    return page.filter { ids.insert($0.id).inserted }
  }

  public func madeSince(_ seen: Set<String>, city: String, days: Int, start: String?) -> Trip? {
    page.first {
      !seen.contains($0.id) && $0.dayCount == days && $0.startDate == start
        && $0.city.localizedCaseInsensitiveCompare(city) == .orderedSame
    }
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
