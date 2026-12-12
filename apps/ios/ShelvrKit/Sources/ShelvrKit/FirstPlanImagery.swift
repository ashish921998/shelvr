import Foundation

extension FirstPlan {
  public var coverImages: [String] {
    let destination = "library-city-" + city
    if trip { return [destination, "plan-" + (focus ?? .sights).rawValue] }
    return ["plan-" + (style ?? .coffee).rawValue, destination]
  }

  public static func matchesPhoto(name: String, candidate: String, distanceInMeters: Double) -> Bool {
    func normalized(_ text: String) -> String {
      text.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: Locale(identifier: "en_US_POSIX"))
        .filter { $0.isLetter || $0.isNumber }
    }
    let expected = normalized(name)
    return distanceInMeters <= 40_000 && !expected.isEmpty && expected == normalized(candidate)
  }
}
