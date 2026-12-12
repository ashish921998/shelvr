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
          GeometryReader { bounds in
            HStack(spacing: 3) {
              ForEach(Array(plan.coverImages.enumerated()), id: \.element) { index, name in
                Color.clear
                  .frame(width: (bounds.size.width - 3) * (index == 0 ? 0.6 : 0.4))
                  .overlay { FirstRunPicture(name: name, ext: "jpg").scaledToFill() }
                  .clipped()
              }
            }
          }
          .frame(height: 126)
          .accessibilityHidden(true)
          ForEach(Array(days[day].enumerated()), id: \.element.name) { index, stop in
            if index > 0 { Divider().padding(.leading, 76) }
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
      FirstPlanThumbnail(city: plan.city, stop: stop, number: index + 1)
        .id(PlacePhotos.Source.planStop(city: plan.city, name: stop.name).id)
      VStack(alignment: .leading, spacing: 3) {
        Text(copy(stop.label)).font(.subheadline).foregroundStyle(palette.muted)
        Text(stop.name).font(.headline).multilineTextAlignment(.leading)
      }
      Spacer(minLength: 0)
      if interactive { Image(systemName: "arrow.up.right").foregroundStyle(palette.muted) }
    }
    .padding(.horizontal, 16).padding(.vertical, 11).contentShape(Rectangle()).accessibilityElement(children: .combine)
  }

  private func mapsURL(_ name: String) -> URL? {
    var link = URLComponents(string: "https://maps.apple.com/")
    link?.queryItems = [URLQueryItem(name: "q", value: name + ", " + city)]
    return link?.url
  }
}

private struct FirstPlanThumbnail: View {
  let city: String
  let stop: FirstPlan.Stop
  let number: Int
  @State private var photo: UIImage?
  @Environment(\.palette) private var palette

  private var symbol: String {
    switch stop.label {
    case "trip.slotWalk": "figure.walk"
    case "trip.slotDrinks": "wineglass"
    case "trip.slotDessert": "birthday.cake"
    case "trip.slotCoffee": "cup.and.saucer"
    case "onboarding.sceneMorning", "onboarding.sceneAfternoon": "mappin.and.ellipse"
    default: "fork.knife"
    }
  }

  var body: some View {
    let source = PlacePhotos.Source.planStop(city: city, name: stop.name)
    Color("AccentColor").opacity(0.14)
      .frame(width: 48, height: 48)
      .overlay {
        if let image = photo ?? PlacePhotos.shared.cached(source) {
          Image(uiImage: image).resizable().scaledToFill()
        } else {
          Image(systemName: symbol).font(.system(size: 19, weight: .medium)).foregroundStyle(palette.foreground)
        }
      }
      .clipShape(.rect(cornerRadius: 13))
      .overlay(alignment: .topLeading) {
        Text(String(number)).font(.system(size: 11, weight: .bold)).foregroundStyle(.black)
          .frame(width: 19, height: 19).background(Color("AccentColor"), in: Circle())
          .overlay { Circle().stroke(palette.surface, lineWidth: 2) }.offset(x: -5, y: -4)
      }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(Text(String(number)))
      .task {
        let image = await PlacePhotos.shared.photo(for: source)
        if !Task.isCancelled { photo = image }
      }
  }
}
