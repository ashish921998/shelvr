import MapKit
import ShelvrKit
import SwiftUI

struct CityPageView: View {
  let city: String
  let plan: (AppLink) -> Void
  @Environment(Backend.self) private var backend
  @Environment(\.palette) private var palette
  @State private var headerCity: LibraryCity?
  @State private var photoSlot: Bool?
  @State private var selected: CityPlace?
  @State private var attempt = 0

  var body: some View {
    let photoCity = headerCity.flatMap { LibraryCityPhoto.candidates(for: $0).isEmpty ? nil : $0 }
    let picked = selected
    CityPlacesView(city: city, onRetry: { attempt += 1 },
      onOpen: { Analytics.capture("city_opened", ["count": $0]) }, openPlan: plan, ready: photoSlot != nil,
      skeleton: SkeletonCityPlaces(palette: palette, showsPhoto: photoSlot ?? true)) { pins, meta in
      if photoSlot == true || meta != nil {
        VStack(alignment: .leading, spacing: 12) {
          if photoSlot == true {
            Color.clear.frame(height: 200)
              .overlay { if let photoCity { LibraryCityPhoto(city: photoCity) } }
              .background(palette.frame)
              .clipShape(.rect(cornerRadius: 24, style: .continuous))
              .accessibilityHidden(true)
          }
          if let meta {
            meta
            mapCard(pins, picked)
          }
        }
        .padding(.top, 6)
      }
    }
    .task(id: attempt) {
      do {
        for try await cities in backend.libraryCities() {
          try Task.checkCancellation()
          headerCity = cities.first { PassportSection.cityKey($0.city) == PassportSection.cityKey(city) }
          let hasPhoto = headerCity.map { !LibraryCityPhoto.candidates(for: $0).isEmpty } ?? false
          if photoSlot == nil || (photoSlot == true && !hasPhoto) { photoSlot = hasPhoto }
        }
      } catch { if !Task.isCancelled { headerCity = nil; if photoSlot == nil { photoSlot = false } } }
    }
    .task {
      try? await Task.sleep(for: .seconds(1))
      if !Task.isCancelled, photoSlot == nil { photoSlot = true }
    }
  }

  @ViewBuilder private func mapCard(_ pins: [CityPlace], _ selected: CityPlace?) -> some View {
    Map(selection: $selected) {
      ForEach(pins) { pin in
        Marker(pin.name, coordinate: .init(latitude: pin.lat, longitude: pin.lng)).tag(pin)
      }
    }
    .mapStyle(palette.mapStyle)
    .frame(height: 220)
    .clipShape(.rect(cornerRadius: 20, style: .continuous))
    if let selected, pins.contains(selected) {
      NavigationLink(value: AppLink.item(selected.itemID)) {
        HStack {
          Image(systemName: "mappin").foregroundStyle(palette.primaryText).accessibilityHidden(true)
          Text(selected.name).bold()
          Spacer()
          Image(systemName: "chevron.right").foregroundStyle(palette.muted).accessibilityHidden(true)
        }
        .padding(14).pill(palette)
      }
    }
  }
}

struct CityPlacesView<Header: View>: View {
  let city: String
  var push: ((AppLink) -> Void)?
  var onRetry: () -> Void = {}
  var onOpen: (_ count: Int) -> Void = { _ in }
  var openPlan: (AppLink) -> Void = { _ in }
  var ready = true
  let skeleton: SkeletonCityPlaces
  @ViewBuilder let header: (_ pins: [CityPlace], _ meta: MetaLine?) -> Header
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @State private var saves: [LibrarySave]?
  @State private var marks: [MapVisit]?
  @State private var visitFailure = false
  @State private var operation = SocialOperation(placement: "mark_visited")
  @State private var attempt = 0
  @State private var failed = false
  @State private var opened = false
  @State private var planning = false

  var body: some View {
    VStack(spacing: 0) {
      if failed { Button(copy("common.retry"), action: retry) }
      else if let saves, ready {
        cityContent(saves)
      } else { skeleton }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .foregroundStyle(palette.foreground)
    .background(palette.background.ignoresSafeArea())
    .buttonStyle(HomeChromePressStyle())
    .navigationTitle(city)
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
          if !opened { opened = true; onOpen(saves.count) }
        }
      } catch { if !Task.isCancelled { failed = true } }
    }
  }

  private func cityContent(_ saves: [LibrarySave]) -> some View {
    let pins = CityPlace.pins(in: saves)
    let went = CityPlace.visited(marks ?? [], among: pins)
    return ScrollView {
      LazyVStack(alignment: .leading, spacing: 12) {
        header(pins, pins.isEmpty ? nil : MetaLine(parts: metaParts(total: pins.count, visited: went.count)))
        if !pins.isEmpty {
          CityVotesView(city: city, pins: pins, palette: palette) { EmptyView() }
          .padding(.top, 4)
          Text(copy("cityMap.placesList")).font(.title3.bold()).accessibilityAddTraits(.isHeader)
            .padding(.top, 10)
          ForEach(pins) { pin in
            placeRow(pin, save: saves.first { $0.id == pin.itemID }, visited: went.contains(pin))
          }
        }
        if visitFailure { Button(copy("common.retry"), action: retry) }
        ForEach(CityPlace.remainingSaves(saves, pins: pins)) { save in
          link(.item(save.id)) {
            SaveCard(save: save, radius: 20)
          }
        }
        if saves.isEmpty {
          ContentUnavailableView(copy("cityMap.noPlacesLeft"), systemImage: "mappin.slash",
            description: Text(copy("cityMap.noPlacesLeftBody", ["city": city])))
        }
      }
      .padding(.horizontal, 20).padding(.top, 6).padding(.bottom, 12)
    }
    .safeAreaInset(edge: .bottom, spacing: 0) {
      if !pins.isEmpty { bottomBar }
    }
  }

  private func retry() {
    attempt += 1
    onRetry()
  }

  private func metaParts(total: Int, visited: Int) -> [MetaLine.Part] {
    var parts = [MetaLine.Part(icon: .pin, text: copy("cityMap.placesFromSaves", count: total))]
    if marks != nil, !visitFailure {
      parts.append(.init(icon: .system("checkmark.seal"),
        text: copy("cityProgress.visited", count: total, ["visited": visited.formatted()])))
    }
    return parts
  }

  @ViewBuilder private func link<Label: View>(_ link: AppLink, @ViewBuilder label: () -> Label) -> some View {
    if let push { Button { push(link) } label: { label() } }
    else { NavigationLink(value: link) { label() } }
  }

  @ViewBuilder private func placeRow(_ pin: CityPlace, save: LibrarySave?, visited: Bool) -> some View {
    HStack(spacing: 0) {
      link(.item(pin.itemID)) {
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
      } else {
        Color.clear.frame(width: 44, height: 44).padding(.trailing, 10)
      }
    }
    .pill(palette)
  }

  private func thumbnail(_ save: LibrarySave?) -> some View {
    let url = save?.coverURL
    return palette.well.frame(width: 56, height: 56)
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
      Button { planning = true } label: {
        Label(copy("plan.make"), systemImage: "sparkles").bold().frame(maxWidth: .infinity)
      }
      .inkButton(palette)
      .sheet(isPresented: $planning) {
        PlanWhenView(city: city, listID: nil, from: "city") { next in
          planning = false
          openPlan(next)
        }
      }
      if let card = cityLink("/city-card") {
        link(card) {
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
