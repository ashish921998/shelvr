import ShelvrKit
import SwiftUI

extension MapPlace {
  func listDetail(visited: Bool, copy: Copy) -> String? {
    let kind = [emoji, MapPinPalette.primaryKind(for: self).map { copy($0.labelKey) }].compactMap { $0 }
    let status = !isSaved ? copy("tripPlanner.badgeSuggested") : visited ? copy("passport.wentNoDate") : nil
    let parts = [kind.isEmpty ? nil : kind.joined(separator: " "), status].compactMap { $0 }
    return parts.isEmpty ? nil : parts.joined(separator: " · ")
  }
}

extension PlaceKind {
  var mapSymbol: String {
    switch self {
    case .food: "fork.knife"
    case .coffee: "cup.and.saucer.fill"
    case .dessert: "birthday.cake.fill"
    case .drinks: "wineglass.fill"
    case .dateNight: "heart.fill"
    case .activities: "ticket.fill"
    case .shopping: "bag.fill"
    case .stay: "bed.double.fill"
    }
  }
}
