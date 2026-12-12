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

  private var reelPlaces: [String] {
    SampleReel.all.first { $0.id == plan.city }?.places.map(\.name) ?? []
  }

  private var city: String {
    let key = "tripTeaser.city" + plan.city.split(separator: "-").map { $0.capitalized }.joined()
    return copy(key)
  }

  private var title: String {
    copy(plan.trip ? "firstPlan.trip" : "firstPlan.date", ["city": city])
  }

  var body: some View {
    let photos = Self.cities[plan.city]?.photos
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
            if index > 0 { Divider().padding(.leading, 80) }
            if interactive, let url = mapsURL(stop.name) {
              Button { openURL(url) } label: { row(stop, index) }.buttonStyle(.plain)
            } else { row(stop, index) }
          }
        }
        .background(palette.surface, in: .rect(cornerRadius: 24))
        .clipShape(.rect(cornerRadius: 24))
        .overlay { RoundedRectangle(cornerRadius: 24).strokeBorder(palette.border) }
        if days[day].contains(where: { photos?[$0.name] == "stop-pamm" }) {
          Text("[PAMM MRD 27](https://commons.wikimedia.org/wiki/File:PAMM_MRD_27.jpg) · © [Phillip Pessar](https://www.flickr.com/photos/southbeachcars/15401350134/) · [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/)")
            .font(.caption2).tint(palette.muted).underline()
        }
      } else {
        Text(copy("errors.tryAgain"))
      }
    }
    .foregroundStyle(palette.foreground)
  }

  private func row(_ stop: FirstPlan.Stop, _ index: Int) -> some View {
    HStack(spacing: 12) {
      FirstPlanThumbnail(places: Self.cities[plan.city], stop: stop, number: index + 1, tripDay: plan.trip ? day + 1 : nil)
      VStack(alignment: .leading, spacing: 3) {
        let fromReel = stop.isFromReel(reelPlaces)
        (Text(copy(stop.label)) + Text(" · ") +
          Text(copy(fromReel ? "firstPlan.fromReel" : "firstPlan.suggested"))
            .foregroundStyle(fromReel ? palette.primaryText : palette.muted))
          .font(.subheadline).foregroundStyle(palette.muted)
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
  let places: FirstPlan.City?
  let stop: FirstPlan.Stop
  let number: Int
  let tripDay: Int?
  @Environment(\.palette) private var palette

  var body: some View {
    let tint = Color(uiColor: MapPinPalette.color(for: stop.kind))
    let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
    shape.fill(tint.opacity(0.12))
      .frame(width: 52, height: 52)
      .overlay {
        if let photo = places?.photos?[stop.name], let file = Bundle.main.url(forResource: photo, withExtension: "jpg"),
          let image = UIImage(contentsOfFile: file.path) {
          Image(uiImage: image).resizable().scaledToFill()
        } else {
          Text(stop.icon(in: places)).font(.system(size: 27))
        }
      }
      .clipShape(shape)
      .overlay(alignment: .topLeading) {
        PlanStopBadge(number: number, color: tripDay.map { palette.tripDay($0) } ?? palette.action,
          onColor: tripDay == nil ? palette.onAction : palette.onTripDay)
          .offset(x: -5, y: -5)
      }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(Text(String(number)))
  }
}
