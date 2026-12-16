import SwiftUI

enum ClayIcon: String, CaseIterable {
  case calendar = "ClayCalendar"
  case city = "ClayCity"
  case date = "ClayDate"
  case map = "ClayMap"
  case passport = "ClayPassport"
  case pin = "ClayPin"
  case save = "ClaySave"
  case trip = "ClayTrip"
}

struct ClayArtwork: View {
  let icon: ClayIcon
  var side: CGFloat = ShelvrStyle.hitTarget

  var body: some View {
    Image(icon.rawValue).resizable().interpolation(.high).scaledToFit()
      .frame(width: side, height: side)
      .accessibilityHidden(true)
  }
}
