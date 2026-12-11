import Foundation

public enum TripFocus: Hashable, Sendable {
  case all
  case day(Int)
  case unplanned

  public var day: Int? {
    switch self {
    case .all: nil
    case .day(let day): day
    case .unplanned: 0
    }
  }
}

public struct TripPin: Identifiable, Sendable {
  public let stop: CityTrip.Stop
  public let day: Int
  public let number: Int
  public var id: String { stop.id }
}

public struct TripFrameKey: Equatable, Sendable {
  public let focus: TripFocus
  public let stops: Set<String>
}

public struct TripPoint: Equatable, Sendable {
  public let lat: Double
  public let lng: Double

  public init(lat: Double, lng: Double) {
    self.lat = lat
    self.lng = lng
  }
}

extension CityTrip {
  static let stayFitKm = 4.0

  public var stayPoint: TripPoint? {
    guard let lat = stay?.lat, let lng = stay?.lng else { return nil }
    return TripPoint(lat: lat, lng: lng)
  }

  public func stops(on day: Int) -> [Stop] {
    day == 0 ? unplanned : days.indices.contains(day - 1) ? days[day - 1] : []
  }

  public func valid(_ focus: TripFocus) -> TripFocus {
    switch focus {
    case .day(let day) where !days.indices.contains(day - 1): days.isEmpty ? .all : .day(days.count)
    case .unplanned where unplanned.isEmpty: .all
    default: focus
    }
  }

  public func pins(for focus: TripFocus) -> [TripPin] {
    let shown = focus.day.map { [$0] } ?? Array(1..<(days.count + 1)) + [0]
    return shown.flatMap { day in
      stops(on: day).enumerated().map { TripPin(stop: $0.element, day: day, number: $0.offset + 1) }
    }
  }

  public func frameKey(for focus: TripFocus) -> TripFrameKey {
    let shown = valid(focus)
    return TripFrameKey(focus: shown, stops: Set(pins(for: shown).map(\.id)))
  }

  public func framed(for focus: TripFocus) -> [TripPoint] {
    let points = pins(for: focus).map { TripPoint(lat: $0.stop.lat, lng: $0.stop.lng) }
    guard let stay = stayPoint else { return points.isEmpty && focus != .all ? framed(for: .all) : points }
    if points.isEmpty { return [stay] }
    let near = focus == .all || points.contains { CityPlace.km($0.lat, $0.lng, stay.lat, stay.lng) <= Self.stayFitKm }
    return near ? points + [stay] : points
  }
}
