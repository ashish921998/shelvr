import Combine
import ConvexMobile
import Foundation

public struct DateStart: Codable, ConvexEncodable, Hashable, Sendable {
  public let name: String
  public let lat: Double
  public let lng: Double
  public let appleId: String?
}

extension Backend {
  public func dateStarts(city: String, listID: String?) -> some AsyncSequence<[DateStart], any Error> {
    var args: [String: ConvexEncodable?] = ["city": city]
    if let listID { args["listId"] = listID }
    return query(listID == nil ? "datePlanData:listDateStarts" : "sharedLists:listDateStarts", with: args, as: [DateStart].self)
  }

  public func dateKinds(city: String) -> some AsyncSequence<[String], any Error> {
    query("datePlanData:listDateKinds", with: ["city": city], as: [String].self)
  }
}
