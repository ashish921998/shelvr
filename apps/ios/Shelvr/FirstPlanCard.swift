import ShelvrKit
import SwiftUI

struct FirstPlanCard: View {
  let plan: FirstPlan
  var interactive = false
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.openURL) private var openURL
  @State private var day = 0

  private static let cities: [String: FirstPlan.City] = {
    guard let url = Bundle.main.url(forResource: "FirstPlans", withExtension: "json"),
      let data = try? Data(contentsOf: url) else { return [:] }
    return (try? JSONDecoder().decode([String: FirstPlan.City].self, from: data)) ?? [:]
  }()

  private var city: String {
    let key = "tripTeaser.city" + plan.city.split(separator: "-").map { $0.capitalized }.joined()
    return copy(key)
  }

  private var title: String {
    copy(plan.trip ? "firstPlan.trip" : "firstPlan.date", ["city": city])
  }

  var body: some View {
    let days = Self.cities[plan.city].map { plan.days(in: $0) } ?? []
    VStack(alignment: .leading, spacing: 14) {
      Text(title).font(.largeTitle.bold()).tracking(-0.6).accessibilityAddTraits(.isHeader)
      Text(copy(plan.example ? "firstPlan.example" : "firstPlan.note")).foregroundStyle(palette.muted)
      if days.count > 1 {
        Picker(copy("trip.howManyDays"), selection: $day) {
          ForEach(days.indices, id: \.self) { index in
            Text(copy("trip.dayTab", ["day": String(index + 1)])).tag(index)
          }
        }.pickerStyle(.segmented)
      }
      if days.indices.contains(day) {
        VStack(alignment: .leading, spacing: 0) {
          Color.clear.frame(height: 126)
            .overlay { FirstRunPicture(name: "library-city-" + plan.city, ext: "jpg").scaledToFill() }
            .clipped()
          ForEach(Array(days[day].enumerated()), id: \.offset) { index, stop in
            if index > 0 { Divider().padding(.leading, 60) }
            if interactive, let url = mapsURL(stop.name) {
              Button { openURL(url) } label: { row(stop, index) }.buttonStyle(.plain)
            } else { row(stop, index) }
          }
        }
        .background(palette.surface, in: .rect(cornerRadius: 24))
        .clipShape(.rect(cornerRadius: 24))
        .overlay { RoundedRectangle(cornerRadius: 24).strokeBorder(palette.border) }
      } else {
        Text(copy("errors.tryAgain"))
      }
    }
    .foregroundStyle(palette.foreground)
  }

  private func row(_ stop: FirstPlan.Stop, _ index: Int) -> some View {
    HStack(spacing: 12) {
      Text(String(index + 1)).font(.subheadline.bold()).foregroundStyle(.black)
        .frame(width: 30, height: 30).background(Color("AccentColor"), in: Circle())
      VStack(alignment: .leading, spacing: 3) {
        Text(copy(stop.label)).font(.subheadline).foregroundStyle(palette.muted)
        Text(stop.name).font(.headline).multilineTextAlignment(.leading)
      }
      Spacer(minLength: 0)
      if interactive { Image(systemName: "arrow.up.right").foregroundStyle(palette.muted) }
    }
    .padding(16).contentShape(Rectangle()).accessibilityElement(children: .combine)
  }

  private func mapsURL(_ name: String) -> URL? {
    var link = URLComponents(string: "https://maps.apple.com/")
    link?.queryItems = [URLQueryItem(name: "q", value: name + ", " + city)]
    return link?.url
  }
}
