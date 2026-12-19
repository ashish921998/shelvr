import Contacts
import MapKit
import ShelvrKit
import SwiftUI

struct MapPlaceSheet: View {
  let place: MapPlace
  let todayHours: PlaceDayHours?
  var userCoordinate: CLLocationCoordinate2D?
  var visitCandidates: [MapPlace]?
  var open: (String) -> Void = { _ in }

  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.dismiss) private var dismiss
  @Environment(\.openURL) private var openURL
  @Environment(\.locale) private var locale
  @Environment(\.palette) private var palette
  @State private var tab = Tab.saves
  @State private var saves: [LibrarySave] = []
  @State private var lookup = Lookup.loading
  @State private var mapsRequestSession: UUID?
  @State private var mapsUnavailable = false
  @State private var mapsDirections = false
  @State private var savesFailed = false
  @State private var savesAttempt = 0
  @State private var streetPhoto: UIImage?
  @State private var visits: [MapVisit]?
  @State private var accountPlaces: [MapPlace]?
  @State private var visitOperation = SocialOperation(placement: "mark_visited")

  private struct SavesRequest: Equatable { let session: UUID; let attempt: Int }
  private enum Tab: CaseIterable {
    case saves, about
    var key: String { self == .saves ? "placePage.savesTab" : "placePage.aboutTab" }
  }

  private enum Lookup {
    case loading, finished(MKMapItem?, session: UUID)

    func streetAddress(in session: UUID) -> String? {
      guard case let .finished(item?, resolvedSession) = self, resolvedSession == session else { return nil }
      return item.placemark.postalAddress?.street
    }

    func fullAddress(in session: UUID) -> String? {
      guard case let .finished(item?, resolvedSession) = self, resolvedSession == session,
        let postal = item.placemark.postalAddress else { return nil }
      return CNPostalAddressFormatter.string(from: postal, style: .mailingAddress)
    }
  }

  var body: some View {
    let address = lookup.streetAddress(in: backend.sessionGeneration)?.trimmingCharacters(in: .whitespacesAndNewlines)
    let fullAddress = lookup.fullAddress(in: backend.sessionGeneration)?.trimmingCharacters(in: .whitespacesAndNewlines)
    ScrollView {
      TimelineView(.everyMinute) { time in
        let hours = shownHours?.display(on: time.date, locale: locale)
        VStack(spacing: 0) {
          hero(palette)
          VStack(spacing: 18) {
            titleBlock(palette, address: address?.isEmpty == false ? address : nil, hours: hours)
            actionTiles(palette)
            if let route = AppLink.goOutRoute(from: place) {
              Button {
                dismiss()
                open(route)
              } label: {
                Label(copy("calendar.planDateOrTrip"), systemImage: "signpost.right.and.left.fill")
                  .font(.subheadline.bold())
                  .frame(maxWidth: .infinity, minHeight: ShelvrStyle.hitTarget)
              }
              .buttonStyle(.bordered).buttonBorderShape(.capsule).tint(palette.primaryText)
            }
            tabs(palette)
            switch tab {
            case .saves: savesList(palette)
            case .about: about(palette, address: fullAddress?.isEmpty == false ? fullAddress : address?.isEmpty == false ? address : nil, hours: hours)
            }
          }
          .padding(.horizontal, 16)
          .padding(.bottom, 24)
        }
      }
    }
    .scrollBounceBehavior(.basedOnSize)
    .foregroundStyle(palette.foreground)
    .background(palette.background.ignoresSafeArea())
    .overlay(alignment: .top) { topButtons(palette) }
    .presentationDetents([.large])
    .presentationDragIndicator(.hidden)
    .task(id: backend.sessionGeneration) { await loadMapItem() }
    .task(id: SavesRequest(session: backend.sessionGeneration, attempt: savesAttempt)) { await loadSaves() }
    .task(id: place.id) { await loadStreetPhoto() }
    .task(id: backend.sessionGeneration) { await watchVisit() }
    .task(id: backend.sessionGeneration) { await watchAccountPlaces() }
    .alert(copy("common.unavailable"), isPresented: $mapsUnavailable) { Button(copy("common.close")) {} }
    .socialOperation(visitOperation, failure: copy("errors.tryAgain"), close: copy("common.close"))
  }

  private func loadStreetPhoto() async {
    guard place.photo == nil else { return }
    streetPhoto = await PlacePhotos.shared.photo(for: .lookAround(place, size: 220))
  }

  private var visited: Bool? {
    guard place.isSaved, let visits, let candidates = visitCandidates ?? accountPlaces else { return nil }
    return MapVisit.isVisited(place, visits, among: candidates)
  }

  private var shownHours: PlaceDayHours? {
    todayHours ?? accountPlaces.flatMap(place.sameVenue)?.todayHours
  }

  private func watchVisit() async {
    visits = nil
    guard place.isSaved else { return }
    do {
      for try await rows in backend.query("placeVisits:listVisits", as: [MapVisit].self) { visits = rows }
    } catch { visits = nil }
  }

  private func watchAccountPlaces() async {
    accountPlaces = nil
    guard place.isSaved, visitCandidates == nil else { return }
    do { for try await places in backend.savedMapPlaces() { accountPlaces = places } } catch { accountPlaces = nil }
  }

  private var shareURL: URL? {
    var parts = URLComponents(string: "https://maps.apple.com/")
    parts?.queryItems = [.init(name: "q", value: place.name), .init(name: "ll", value: "\(place.lat),\(place.lng)")]
    return parts?.url
  }

  private var kindColor: Color { Color(uiColor: MapPinPalette.color(for: MapPinPalette.primaryKind(for: place))) }

  private func hero(_ palette: HomeChromePalette) -> some View {
    RemoteImage(url: place.photo) { phase in
      let image = phase.image ?? streetPhoto.map { Image(uiImage: $0) }
      ZStack(alignment: .top) {
        CoverWash(height: 360, opacity: 0.55, fade: [.black, .black.opacity(0.7), .clear]) {
          Color.clear.overlay { photo(image) }.clipped()
        }
        Group {
          if let image { image.resizable().scaledToFill() }
          else if place.photo == nil {
            ZStack {
              kindColor
              if let emoji = place.emoji { Text(emoji).font(.system(size: 96)) }
              else { Image(systemName: "mappin").font(.system(size: 64, weight: .semibold)).foregroundStyle(.white) }
            }
          } else { kindColor }
        }
        .frame(width: 220, height: 220)
        .clipShape(RoundedRectangle(cornerRadius: 44, style: .continuous))
        .shadow(color: palette.shadow.opacity(0.18), radius: 12, y: 6)
        .padding(.top, 72)
        .accessibilityHidden(true)
      }
      .frame(height: 300, alignment: .top)
    }
  }

  @ViewBuilder private func photo(_ image: Image?) -> some View {
    if let image { image.resizable().scaledToFill() } else { kindColor }
  }

  private func topButtons(_ palette: HomeChromePalette) -> some View {
    HStack {
      topButton("xmark", label: copy("common.close")) { dismiss() }
      Spacer()
      Menu {
        if let visited {
          Button {
            let next = !visited
            visitOperation.run {
              try await backend.changeVisit(place, went: next)
              Analytics.capture("city_place_visited", ["visited": next])
            }
          } label: {
            Label(copy(visited ? "cityProgress.unmarkVisited" : "cityProgress.markVisited", ["name": place.name]),
              systemImage: visited ? "checkmark.seal.fill" : "seal")
          }
          .disabled(visitOperation.busy)
        }
        if let shareURL {
          ShareLink(item: shareURL, subject: Text(place.name), message: Text(place.name)) {
            Label(copy("common.share"), systemImage: "square.and.arrow.up")
          }
        }
        Button { requestMaps(directions: false) } label: { Label(copy("plan.openMaps"), systemImage: "map") }
      } label: {
        CoverButton(symbol: "ellipsis", size: 44, font: .subheadline.weight(.semibold))
      }
      .accessibilityLabel(copy("aha.sheetMore"))
    }
    .padding(.horizontal, 16).padding(.top, 12)
    .buttonStyle(HomeChromePressStyle())
  }

  private func topButton(_ symbol: String, label: String, action: @escaping () -> Void) -> some View {
    Button(action: action) { CoverButton(symbol: symbol, size: 44, font: .subheadline.weight(.semibold)) }.accessibilityLabel(label)
  }

  private func titleBlock(_ palette: HomeChromePalette, address: String?, hours: PlaceDayHours.Display?) -> some View {
    VStack(spacing: 6) {
      Text(place.name)
        .font(.title.bold())
        .multilineTextAlignment(.center)
        .accessibilityAddTraits(.isHeader)
        .fixedSize(horizontal: false, vertical: true)
      let distance = distanceText
      if address != nil || distance != nil {
        HStack(spacing: 0) {
          if let address { Text(address).lineLimit(1).truncationMode(.tail) }
          if address != nil, distance != nil { Text(" · ").fixedSize() }
          if let distance { Text(distance).lineLimit(1).fixedSize() }
        }
        .font(.subheadline).foregroundStyle(palette.muted)
        .accessibilityElement(children: .combine)
      } else if place.appleId != nil {
        Text(" ").font(.subheadline).accessibilityHidden(true)
      }
      if let text = hoursText(hours) {
        Text(text).font(.subheadline).foregroundStyle(palette.muted).multilineTextAlignment(.center)
      }
    }
    .frame(maxWidth: .infinity)
  }

  private var distanceText: String? {
    guard let userCoordinate else { return nil }
    let meters = CLLocation(latitude: userCoordinate.latitude, longitude: userCoordinate.longitude)
      .distance(from: CLLocation(latitude: place.lat, longitude: place.lng))
    return MKDistanceFormatter().string(fromDistance: meters)
  }

  private func hoursText(_ hours: PlaceDayHours.Display?) -> String? {
    switch hours {
    case .closed: copy("map.closedToday")
    case .allDay: copy("map.openAllDay")
    case let .ranges(text): copy("map.hoursToday", ["hours": text])
    case nil: nil
    }
  }

  private var phoneURL: URL? {
    guard case let .finished(item?, _) = lookup, let phone = item.phoneNumber else { return nil }
    let digits = phone.filter { $0.isNumber || $0 == "+" }
    return digits.isEmpty ? nil : URL(string: "tel:" + digits)
  }

  private var websiteURL: URL? {
    guard case let .finished(item?, _) = lookup, let url = item.url, ["http", "https"].contains(url.scheme?.lowercased()) else { return nil }
    return url
  }

  private func actionTiles(_ palette: HomeChromePalette) -> some View {
    let openingMaps = mapsRequestSession == backend.sessionGeneration
    return HStack(spacing: 8) {
      if place.appleId != nil { linkTile("phone.fill", copy("placePage.call"), phoneURL, palette) }
      tile("location.fill", copy("trip.directions"), palette) { requestMaps(directions: true) }
        .disabled(openingMaps).opacity(openingMaps ? 0.65 : 1)
      if place.appleId != nil { linkTile("globe", copy("placePage.website"), websiteURL, palette) }
    }
    .buttonStyle(HomeChromePressStyle())
  }

  private func linkTile(_ symbol: String, _ title: String, _ url: URL?, _ palette: HomeChromePalette) -> some View {
    tile(symbol, title, palette) { if let url { openURL(url) } }
      .disabled(url == nil).opacity(url == nil ? 0 : 1).accessibilityHidden(url == nil)
  }

  private func tile(_ symbol: String, _ title: String, _ palette: HomeChromePalette,
    action: @escaping () -> Void) -> some View {
    Button(action: action) {
      VStack(spacing: 4) {
        Image(systemName: symbol).font(.title3).accessibilityHidden(true)
        Text(title).font(.subheadline.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.8)
      }
      .frame(maxWidth: .infinity, minHeight: 66)
      .pill(palette, radius: 20)
      .contentShape(Rectangle())
    }
  }

  private func tabs(_ palette: HomeChromePalette) -> some View {
    HStack(spacing: 0) {
      ForEach(Tab.allCases, id: \.self) { item in
        Button { tab = item } label: {
          VStack(spacing: 8) {
            Text(copy(item.key)).font(.subheadline.weight(.semibold))
              .foregroundStyle(tab == item ? palette.foreground : palette.muted)
            Rectangle().fill(tab == item ? palette.ink : palette.border).frame(height: tab == item ? 2.5 : 1)
              .frame(height: 2.5, alignment: .bottom)
          }
          .frame(maxWidth: .infinity).frame(minHeight: 44)
          .contentShape(Rectangle())
        }
        .accessibilityAddTraits(tab == item ? .isSelected : [])
      }
    }
    .buttonStyle(.plain)
  }

  @ViewBuilder private func savesList(_ palette: HomeChromePalette) -> some View {
    LazyVStack(spacing: 8) {
      if savesFailed {
        Button(copy("common.retry")) { savesAttempt += 1 }.frame(minHeight: 44)
      }
      ForEach(saves) { save in
        Button {
          dismiss()
          open("/item/" + save.id)
        } label: {
          HStack(spacing: 12) {
            Group {
              if let url = save.coverURL {
                RemoteImage(url: url, pixels: 400) { phase in
                  if let image = phase.image { image.resizable().scaledToFill() } else { palette.border }
                }
              } else {
                Image(systemName: "bookmark").font(.title3).foregroundStyle(palette.muted)
                  .frame(maxWidth: .infinity, maxHeight: .infinity).background(palette.background)
              }
            }
            .frame(width: 64, height: 64)
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            VStack(alignment: .leading, spacing: 3) {
              Text(save.name(copy: copy)).font(.subheadline.weight(.semibold)).lineLimit(2)
              if let site = save.siteName ?? save.url.flatMap({ URL(string: $0)?.host }) {
                Text(site).font(.caption).foregroundStyle(palette.muted).lineLimit(1)
              }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
          }
          .padding(10)
          .pill(palette, radius: 28)
          .contentShape(Rectangle())
        }
        .buttonStyle(HomeChromePressStyle())
      }
    }
  }

  @ViewBuilder private func about(_ palette: HomeChromePalette, address: String?, hours: PlaceDayHours.Display?) -> some View {
    let city = place.city.flatMap { address?.localizedCaseInsensitiveContains($0) == true ? nil : $0 }
    let context = [place.kinds.first.map { copy($0.labelKey) }, city].compactMap { $0 }.joined(separator: " · ")
    let rows: [(String, String)] = [
      address.map { ("mappin", $0) }, hoursText(hours).map { ("clock", $0) },
      context.isEmpty ? nil : ("tag", context)
    ].compactMap { $0 }
    VStack(alignment: .leading, spacing: 12) {
      ForEach(rows.indices, id: \.self) { index in
        Label(rows[index].1, systemImage: rows[index].0).font(.subheadline)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
    }
    .padding(16)
    .pill(palette, radius: 28)
  }

  private func requestMaps(directions: Bool) {
    guard backend.userID != nil else { return }
    mapsDirections = directions
    let session = backend.sessionGeneration
    if case let .finished(item, resolvedSession) = lookup, resolvedSession == session { openMaps(item) }
    else { mapsRequestSession = session }
  }

  private func loadMapItem() async {
    lookup = .loading
    guard let owner = backend.userID else { return }
    let session = backend.sessionGeneration
    let resolved: MKMapItem?
    if let raw = place.appleId, let identifier = MKMapItem.Identifier(rawValue: raw) {
      resolved = try? await MKMapItemRequest(mapItemIdentifier: identifier).mapItem
    } else {
      resolved = nil
    }
    guard !Task.isCancelled, backend.userID == owner, backend.sessionGeneration == session else { return }
    lookup = .finished(resolved, session: session)
    if mapsRequestSession == session { openMaps(resolved) }
  }

  private func loadSaves() async {
    saves = []
    savesFailed = false
    guard backend.userID != nil else { return }
    do {
      if let city = place.city, !city.isEmpty {
        for try await rows in backend.citySaves(city) { try Task.checkCancellation(); saves = place.saves(among: rows) }
      } else if case let .saved(itemID) = place.source {
        for try await row in backend.librarySave(id: itemID) { try Task.checkCancellation(); saves = row.map { [$0] } ?? [] }
      }
    } catch {
      guard !Task.isCancelled else { return }
      saves = []
      savesFailed = true
    }
  }

  private func openMaps(_ resolved: MKMapItem?) {
    defer { mapsRequestSession = nil }
    if let resolved {
      mapsUnavailable = !resolved.openInMaps(launchOptions: launchOptions)
      return
    }
    let item: MKMapItem
    if #available(iOS 26.0, *) {
      item = MKMapItem(location: CLLocation(latitude: place.lat, longitude: place.lng), address: nil)
    } else {
      item = MKMapItem(placemark: MKPlacemark(coordinate: place.coordinate))
    }
    item.name = place.name
    mapsUnavailable = !item.openInMaps(launchOptions: launchOptions)
  }

  private var launchOptions: [String: Any]? {
    mapsDirections ? [MKLaunchOptionsDirectionsModeKey: MKLaunchOptionsDirectionsModeDefault] : nil
  }
}
