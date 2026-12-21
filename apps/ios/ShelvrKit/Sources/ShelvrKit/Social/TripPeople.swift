import Foundation

public struct TripPeople {
  public enum Face: Equatable { case you, initial(String), someone }

  private static let limit = 2

  public let faces: [Face]

  public init?(members: [SharedListDetail.Member]) {
    let others = members.filter { !$0.isYou }
    guard members.contains(where: \.isYou), !others.isEmpty else { return nil }
    let named = others.compactMap { Self.initial($0.firstName) }.map(Face.initial)
    let unnamed = others.filter { Self.initial($0.firstName) == nil }.map { _ in Face.someone }
    faces = Array(([Face.you] + named + unnamed).prefix(Self.limit))
  }

  private static func initial(_ name: String?) -> String? {
    name?.trimmingCharacters(in: .whitespacesAndNewlines).first.map { String(String($0).uppercased().prefix(1)) }
  }
}
