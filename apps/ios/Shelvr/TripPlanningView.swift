import ShelvrKit
import SwiftUI

struct TripPlanningView: View {
  let city: String
  let days: Int
  let savedCount: Int?
  let fromList: Bool
  let likes: String
  let stay: String?
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 18) {
        Color.secondary.opacity(0.12)
          .overlay { LibraryCityPhoto(city: LibraryCity(named: city), height: 200, sceneryOnly: true) }
          .frame(height: 200)
          .clipShape(RoundedRectangle(cornerRadius: ShelvrStyle.Radius.card, style: .continuous))
          .accessibilityHidden(true)
        Text(copy("tripPlanner.revealTitle", ["city": city])).displayFont(.title).foregroundStyle(palette.foreground)
          .fixedSize(horizontal: false, vertical: true)
          .accessibilityAddTraits(.isHeader)
        VStack(alignment: .leading, spacing: 12) {
          fact("calendar", copy("trip.dayCount", count: days))
          if fromList {
            fact("list.bullet", copy("tripSetup.fromList"))
          } else if let savedCount, savedCount > 0 {
            fact("bookmark.fill", copy("tripSetup.planUsesSaves", count: savedCount))
          }
          fact("heart.fill", likes)
          if let stay { fact("bed.double.fill", copy("tripPlanner.stayingAt", ["name": stay])) }
        }
        HStack(spacing: 10) {
          ProgressView()
          Text(copy("tripSetup.planningNote")).font(.subheadline).foregroundStyle(palette.muted)
        }
        .padding(.top, 4)
      }
      .padding(.horizontal, 20).padding(.vertical, 12)
      .frame(maxWidth: 560, alignment: .leading)
      .frame(maxWidth: .infinity)
    }
    .accessibilityElement(children: .contain)
  }

  private func fact(_ symbol: String, _ text: String) -> some View {
    Label {
      Text(text).font(.body.weight(.semibold)).foregroundStyle(palette.foreground).fixedSize(horizontal: false, vertical: true)
    } icon: {
      Image(systemName: symbol).foregroundStyle(palette.primaryText).accessibilityHidden(true)
    }
  }
}
