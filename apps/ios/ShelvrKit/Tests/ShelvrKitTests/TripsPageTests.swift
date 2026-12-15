import Foundation
import Testing
@testable import ShelvrKit

@Test func pagedTripsKeepTheFirstAppearanceAcrossUpdates() throws {
  let json = """
    {"isDone":false,"continueCursor":"c","page":[
    {"_id":"a","city":"A","dayCount":2,"stopCount":1},
    {"_id":"b","city":"B","dayCount":4,"stopCount":8},
    {"_id":"b","city":"B","dayCount":4,"stopCount":8}]}
    """
  let page = try JSONDecoder().decode(TripsPage.self, from: Data(json.utf8))
  #expect(page.newTrips(after: ["a"]).map(\.id) == ["b"])
}

@Test func aRetriedPlanFindsTheTripTheLostAttemptAlreadyMade() throws {
  let json = """
    {"isDone":true,"continueCursor":"c","page":[
    {"_id":"new","city":"lisbon","dayCount":3,"stopCount":9},
    {"_id":"dated","city":"Lisbon","startDate":"2027-03-20","dayCount":3,"stopCount":9},
    {"_id":"other","city":"Porto","dayCount":3,"stopCount":4},
    {"_id":"old","city":"Lisbon","dayCount":3,"stopCount":7}]}
    """
  let page = try JSONDecoder().decode(TripsPage.self, from: Data(json.utf8))
  #expect(page.madeSince(["old", "other"], city: "Lisbon", days: 3, start: nil)?.id == "new")
  #expect(page.madeSince(["old", "other"], city: "Lisbon", days: 4, start: nil) == nil)
  #expect(page.madeSince(["old", "other", "new", "dated"], city: "Lisbon", days: 3, start: nil) == nil)
  #expect(page.madeSince(["old", "other"], city: "Lisbon", days: 3, start: "2027-03-20")?.id == "dated")
  #expect(page.madeSince(["old", "other", "dated"], city: "Lisbon", days: 3, start: "2027-03-21") == nil)
}
