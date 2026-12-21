import Foundation

public struct TripPeople: Equatable {
  public enum Face: Equatable { case you, initial(String), someone }

  public static let limit = 2

  public let faces: [Face]

  public init?(members: [SharedListDetail.Member]) {
    guard members.contains(where: \.isYou), members.contains(where: { !$0.isYou }) else { return nil }
    let others = members.filter { !$0.isYou }
    let named = others.compactMap { Self.initial($0.firstName) }.map(Face.initial)
    let unnamed = others.filter { Self.initial($0.firstName) == nil }.map { _ in Face.someone }
    faces = Array(([Face.you] + named + unnamed).prefix(Self.limit))
  }

  private static func initial(_ name: String?) -> String? {
    name?.trimmingCharacters(in: .whitespacesAndNewlines).first.map { String($0).uppercased() }
  }
}
