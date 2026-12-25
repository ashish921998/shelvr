import Foundation

public enum LaunchSeason: Sendable {
  case winter, spring, summer, autumn

  public static func current(date: Date = .now, region: String? = Locale.current.region?.identifier)
    -> Self
  {
    let southern = [
      "AR", "AU", "BO", "BR", "BW", "CL", "FJ", "LS", "MG", "MU", "MW", "MZ", "NA", "NC", "NZ",
      "PE", "PF", "PG", "PY", "RE", "SZ", "UY", "ZA", "ZM", "ZW",
    ]
    let month = Calendar(identifier: .gregorian).component(.month, from: date)
    return season(month: month, southern: southern.contains(region ?? ""))
  }

  static func season(month: Int, southern: Bool) -> Self {
    switch (month + (southern ? 6 : 0)) % 12 {
    case 0...2: .winter
    case 3...5: .spring
    case 6...8: .summer
    default: .autumn
    }
  }
}
