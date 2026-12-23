import ShelvrKit
import SwiftUI

struct FirstPlanCard: View {
  let plan: FirstPlan
  var interactive = false
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.openURL) private var openURL
  @State private var day = 0
  @Environment(\.accessibilityReduceMotion) private var reduced
  @Environment(\.dynamicTypeSize) private var type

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
    let days = Self.cities[plan.city].map { plan.days(in: $0, reel: reelPlaces) } ?? []
    let ideas = Self.cities[plan.city].map { plan.moreIdeas(in: $0, reel: reelPlaces) } ?? []
    VStack(alignment: .leading, spacing: 14) {
      Text(title).firstRunTitle()
      Text(copy(plan.example ? "firstPlan.example" : "firstPlan.note")).foregroundStyle(palette.muted)
      if days.count > 3 || (days.count > 1 && type.isAccessibilitySize) {
        daySelector(count: days.count)
      } else if days.count > 1 {
        Picker(copy("trip.howManyDays"), selection: $day) {
          ForEach(days.indices, id: \.self) { index in
            Text(copy("trip.dayTab", ["day": String(index + 1)])).tag(index)
          }
        }.pickerStyle(.segmented)
      }
      if days.indices.contains(day) {
        VStack(alignment: .leading, spacing: 0) {
          PlanPostcard(plan: plan, compact: true)
          ForEach(Array(days[day].enumerated()), id: \.element.name) { index, stop in
            if index > 0 { Divider().padding(.leading, ShelvrStyle.Space.inset + ShelvrStyle.tileSide + ShelvrStyle.Space.row) }
            if interactive, let url = mapsURL(stop.name) {
              Button { openURL(url) } label: { row(stop, index) }.buttonStyle(.plain)
            } else { row(stop, index) }
          }
        }
        .background(palette.surface, in: .rect(cornerRadius: ShelvrStyle.Radius.story))
        .clipShape(.rect(cornerRadius: ShelvrStyle.Radius.story))
        .overlay { RoundedRectangle(cornerRadius: ShelvrStyle.Radius.story).strokeBorder(palette.border) }
        if !ideas.isEmpty {
          Text(copy("hybrid.ideas")).font(.headline).accessibilityAddTraits(.isHeader)
          ForEach(ideas, id: \.name) { stop in
            let label = stop.isFromReel(reelPlaces) ? copy("firstPlan.fromReel") : activityLabel(stop)
            let idea = VStack(alignment: .leading, spacing: ShelvrStyle.Space.tight) {
              Text(label).font(.subheadline).foregroundStyle(palette.primaryText)
              Text(stop.name).font(.headline)
            }
            if interactive, let url = mapsURL(stop.name) {
              Button { openURL(url) } label: { idea }.buttonStyle(.plain)
            } else { idea }
          }
        }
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

  private func daySelector(count: Int) -> some View {
    VStack(alignment: .leading, spacing: ShelvrStyle.Space.related) {
      Text(copy("trip.dayCount", count: count)).font(.subheadline.bold()).foregroundStyle(palette.muted)
      ScrollViewReader { proxy in
        ScrollView(.horizontal) {
          HStack(spacing: ShelvrStyle.Space.related) {
            ForEach(0..<count, id: \.self) { index in
              Button {
                day = index
                withAnimation(reduced ? nil : .snappy) { proxy.scrollTo(index, anchor: .center) }
              } label: {
                Text(copy("trip.dayTab", ["day": (index + 1).formatted()]))
                  .font(.subheadline.bold()).fixedSize()
                  .padding(.horizontal, ShelvrStyle.Space.inset)
                  .frame(minHeight: ShelvrStyle.hitTarget)
                  .foregroundStyle(day == index ? palette.onHoney : palette.foreground)
                  .background(day == index ? palette.honey : palette.surface, in: Capsule())
              }
              .buttonStyle(.plain)
              .accessibilityAddTraits(day == index ? .isSelected : [])
              .id(index)
            }
          }
        }.scrollIndicators(.hidden)
      }
    }
  }

  private func activityLabel(_ stop: FirstPlan.Stop) -> String {
    ([stop.label] + stop.otherLabels).map { copy($0) }.formatted(.list(type: .and))
  }

  private func row(_ stop: FirstPlan.Stop, _ index: Int) -> some View {
    HStack(spacing: ShelvrStyle.Space.row) {
      FirstPlanThumbnail(places: Self.cities[plan.city], stop: stop,
        spot: SampleReel.all.first { $0.id == plan.city }?.places.first { $0.name == stop.name },
        number: index + 1, tripDay: plan.trip ? day + 1 : nil)
      VStack(alignment: .leading, spacing: 3) {
        let fromReel = stop.isFromReel(reelPlaces)
        (Text(activityLabel(stop)) + Text(" · ") +
          Text(copy(fromReel ? "firstPlan.fromReel" : "firstPlan.suggested"))
            .foregroundStyle(fromReel ? palette.primaryText : palette.muted))
          .font(.subheadline).foregroundStyle(palette.muted)
        Text(stop.name).font(.headline).multilineTextAlignment(.leading)
      }
      Spacer(minLength: 0)
      if interactive { Image(systemName: "arrow.up.right").foregroundStyle(palette.muted) }
    }
    .padding(.horizontal, ShelvrStyle.Space.inset).padding(.vertical, 11).contentShape(Rectangle()).accessibilityElement(children: .combine)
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
  let spot: SampleReel.Spot?
  let number: Int
  let tripDay: Int?
  @Environment(\.palette) private var palette

  var body: some View {
    let artwork = PlaceArtwork(kind: stop.kind, icon: stop.icon(in: places), picture: places?.photos?[stop.name])
    Group {
      if let spot {
        PlacePhoto(source: .spot(.init(latitude: spot.lat, longitude: spot.lng))) { artwork }
      } else { artwork }
    }
      .placeTile()
      .overlay(alignment: .topLeading) {
        PlanStopBadge(number: number, color: tripDay.map { palette.tripDay($0) } ?? palette.action,
          onColor: tripDay == nil ? palette.onAction : palette.onTripDay)
          .offset(x: -5, y: -5)
      }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(Text(String(number)))
  }
}
