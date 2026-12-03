import MapKit
import ShelvrKit
import SwiftUI

struct CityPlacesView: View {
  let city: String
  var inSheet = false
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.colorScheme) private var scheme
  @AppStorage("swift.appearance") private var appearance = "system"
  @State private var headerCity: LibraryCity?
  @State private var saves: [LibrarySave]?
  @State private var marks: [MapVisit]?
  @State private var visitFailure = false
  @State private var operation = SocialOperation(placement: "mark_visited")
  @State private var selected: CityPlace?
  @State private var attempt = 0
  @State private var failed = false
  @State private var opened = false

  private var palette: HomeChromePalette { HomeChromePalette(scheme, appearance: appearance) }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if inSheet {
        Text(city).displayFont(30, relativeTo: .title).accessibilityAddTraits(.isHeader)
          .padding(.horizontal, 20).padding(.top, 20)
      }
      Group {
        if failed { Button(copy("common.retry")) { attempt += 1 } }
        else if let saves {
          cityContent(saves)
        } else { SkeletonCityPlaces(palette: palette, showsMedia: !inSheet) }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .foregroundStyle(palette.foreground)
    .background(palette.background.ignoresSafeArea())
    .buttonStyle(HomeChromePressStyle())
    .navigationTitle(city)
    .task(id: attempt) {
      guard !inSheet else { return }
      do {
        for try await cities in backend.query("items:listCities", as: [LibraryCity].self) {
          try Task.checkCancellation()
          headerCity = cities.first { PassportSection.cityKey($0.city) == PassportSection.cityKey(city) }
        }
      } catch { if !Task.isCancelled { headerCity = nil } }
    }
    .socialOperation(operation, failure: copy("errors.tryAgain"), close: copy("common.close"))
    .task(id: attempt) {
      marks = nil
      visitFailure = false
      do {
        for try await next in backend.query("placeVisits:listVisits", as: [MapVisit].self) {
          try Task.checkCancellation()
          marks = next
        }
      } catch { if !Task.isCancelled { visitFailure = true } }
    }
    .task(id: attempt) {
      failed = false
      do {
        for try await saves in backend.citySaves(city) {
          self.saves = saves
          if !opened, !inSheet { opened = true; Analytics.capture("city_opened", ["count": saves.count]) }
        }
      } catch { if !Task.isCancelled { failed = true } }
    }
  }

  private func cityContent(_ saves: [LibrarySave]) -> some View {
    let pins = CityPlace.pins(in: saves)
    let went = CityPlace.visited(marks ?? [], among: pins)
    return ScrollView {
      LazyVStack(alignment: .leading, spacing: 12) {
        if !inSheet, let headerCity {
          LibraryCityPhoto(city: headerCity, height: 200)
            .background(palette.frame)
            .clipShape(.rect(cornerRadius: 24, style: .continuous))
            .accessibilityHidden(true)
        }
        if !pins.isEmpty {
          MetaLine(parts: metaParts(total: pins.count, visited: went.count))
          if !inSheet { mapCard(pins) }
          CityVotesView(city: city, pins: pins, palette: palette) {
            if let link = cityLink("/go-out") {
              NavigationLink(value: link) {
                CityActionLabel(title: copy("plan.goOut"), symbol: "figure.walk", palette: palette)
              }
            }
          }
          .padding(.top, 4)
          Text(copy("cityMap.placesList")).font(.title3.bold()).accessibilityAddTraits(.isHeader)
            .padding(.top, 10)
          ForEach(pins) { pin in
            placeRow(pin, save: saves.first { $0.id == pin.itemID }, visited: went.contains(pin))
          }
        }
        if visitFailure { Button(copy("common.retry")) { attempt += 1 } }
        ForEach(CityPlace.remainingSaves(saves, pins: pins)) { save in
          if let link = AppLink("/item/" + save.id) {
            NavigationLink(value: link) {
              LibrarySaveRow(save: save, featured: true)
                .padding(10).frame(maxWidth: .infinity, alignment: .leading).pill(palette)
            }
          }
        }
        if saves.isEmpty {
          ContentUnavailableView(copy("cityMap.noPlacesLeft"), systemImage: "mappin.slash",
            description: Text(copy("cityMap.noPlacesLeftBody", ["city": city])))
        }
      }
      .padding(.horizontal, 20).padding(.top, inSheet ? 6 : 12).padding(.bottom, 12)
    }
    .safeAreaInset(edge: .bottom, spacing: 0) {
      if !pins.isEmpty { bottomBar }
    }
  }

  private func metaParts(total: Int, visited: Int) -> [MetaLine.Part] {
    var parts = [MetaLine.Part(icon: .pin, text: copy("cityMap.placesFromSaves", count: total))]
    if marks != nil, !visitFailure {
      parts.append(.init(icon: .system("checkmark.seal"),
        text: copy("cityProgress.visited", count: total, ["visited": visited.formatted()])))
    }
    return parts
  }

  @ViewBuilder private func mapCard(_ pins: [CityPlace]) -> some View {
    Map(selection: $selected) {
      ForEach(pins) { pin in
        Marker(pin.name, coordinate: .init(latitude: pin.lat, longitude: pin.lng)).tag(pin)
      }
    }
    .frame(height: 220)
    .clipShape(.rect(cornerRadius: 20, style: .continuous))
    if let selected, pins.contains(selected), let link = AppLink("/item/" + selected.itemID) {
      actionRow(link, title: selected.name, symbol: "mappin")
    }
  }

  private func actionRow(_ link: AppLink, title: String, symbol: String) -> some View {
    NavigationLink(value: link) {
      HStack {
        Image(systemName: symbol).foregroundStyle(palette.primaryText).accessibilityHidden(true)
        Text(title).bold()
        Spacer()
        Image(systemName: "chevron.right").foregroundStyle(palette.muted).accessibilityHidden(true)
      }
      .padding(14).pill(palette)
    }
  }

  @ViewBuilder private func placeRow(_ pin: CityPlace, save: LibrarySave?, visited: Bool) -> some View {
    if let link = AppLink("/item/" + pin.itemID) {
      HStack(spacing: 0) {
        NavigationLink(value: link) {
          HStack(spacing: 12) {
            thumbnail(save)
            VStack(alignment: .leading, spacing: 4) {
              Text(pin.name).bold().lineLimit(2)
              if let title = save?.name(copy: copy), title != pin.name {
                MetaLine(parts: [.init(text: title)])
              }
            }
          }
          .multilineTextAlignment(.leading)
          .padding(10).frame(maxWidth: .infinity, alignment: .leading)
          .contentShape(Rectangle())
        }
        if marks != nil, !visitFailure {
          Button {
            let next = !visited
            operation.run { try await backend.changeVisit(pin, went: next)
              Analytics.capture("city_place_visited", ["visited": next]) }
          } label: {
            Image(systemName: visited ? "checkmark.seal.fill" : "seal")
              .foregroundStyle(visited ? palette.primaryText : palette.foreground)
              .frame(width: 44, height: 44)
          }.buttonStyle(.borderless).disabled(operation.busy)
            .accessibilityLabel(visited ? copy("cityProgress.unmarkVisited", ["name": pin.name]) : copy("passport.stampPlaceLabel", ["name": pin.name]))
            .accessibilityAddTraits(visited ? .isSelected : [])
            .padding(.trailing, 10)
        }
      }
      .pill(palette)
    }
  }

  private func thumbnail(_ save: LibrarySave?) -> some View {
    let url = (save?.imageUrl ?? save?.heroImageUrl).flatMap(URL.init(string:))
    return palette.background.frame(width: 56, height: 56)
      .overlay {
        AsyncImage(url: url) { phase in
          if let image = phase.image { image.resizable().scaledToFill() }
          else { TeardropPin().fill(palette.muted, style: FillStyle(eoFill: true)).frame(width: 15, height: 20) }
        }
      }
      .clipShape(.rect(cornerRadius: 14, style: .continuous))
      .accessibilityHidden(true)
  }

  private var bottomBar: some View {
    HStack {
      if let link = cityLink("/new-trip") {
        NavigationLink(value: link) {
          Label(copy("homePlaces.planTrip"), systemImage: "suitcase")
            .bold().frame(maxWidth: .infinity)
        }
        .inkButton(palette)
        .simultaneousGesture(TapGesture().onEnded { Analytics.capture("city_plan_started", ["kind": "trip", "from": "direct"]) })
      }
      if let link = cityLink("/city-card") {
        NavigationLink(value: link) {
          Image(systemName: "square.and.arrow.up").frame(width: 50, height: 50)
            .background(palette.frame, in: Circle())
        }.accessibilityLabel(copy("cityCard.share"))
      }
    }
    .padding(.horizontal, 20).padding(.vertical, 8)
    .background(palette.background)
  }

  private func cityLink(_ route: String) -> AppLink? {
    var parts = URLComponents()
    parts.path = route
    parts.queryItems = [URLQueryItem(name: "city", value: city)]
    return parts.string.flatMap { AppLink($0) }
  }
}
