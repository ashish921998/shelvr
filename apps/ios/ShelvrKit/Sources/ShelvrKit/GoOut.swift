import Combine
import ConvexMobile
import Foundation

public struct DateStart: Codable, ConvexEncodable, Hashable, Sendable {
  public let name: String
  public let lat: Double
  public let lng: Double
  public let appleId: String?
}

public enum DateKinds: Equatable, Sendable {
  case loading, only([String]), all

  public func offers(_ kind: String) -> Bool {
    switch self {
    case .loading: false
    case .all: true
    case let .only(kinds): kind == "surprise" ? kinds.count > 1 : kinds.contains(kind)
    }
  }

  @MainActor public static func watch(_ results: some AsyncSequence<[String], any Error>, update: (Self) -> Void) async {
    update(.loading)
    var answered = false
    do { for try await kinds in results { answered = true; update(.only(kinds)) } }
    catch { if !Task.isCancelled, !answered { update(.all) } }
  }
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
