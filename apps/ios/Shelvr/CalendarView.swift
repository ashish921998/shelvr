import MapKit
import ShelvrKit
import SwiftUI

struct CalendarView: View {
  let palette: HomeChromePalette
  let city: String?
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.locale) private var locale
  @Environment(\.dynamicTypeSize) private var type
  @State private var today = PlanDay.today()
  @State private var day = PlanDay.today()
  @State private var trips: WeekAnswer<[CalendarTrip]>?
  @State private var plans: WeekAnswer<[SavedDatePlan]>?
  @State private var cities: [LibraryCity] = []
  @State private var saved: [MapPlace]?
  @State private var visits: [MapVisit]?
  @State private var placesFailed = false
  @State private var visitsFailed = false
  @State private var attempt = 0
  @State private var suggestionsAttempt = 0
  @State private var removing: String?
  @State private var removeFailed = false

  init(palette: HomeChromePalette, city: String?, initialDay: PlanDay? = nil) {
    self.palette = palette
    self.city = city
    _day = State(initialValue: initialDay ?? PlanDay.today())
  }

  private var week: [PlanDay] { day.week }

  private struct WeekRequest: Hashable { let week: String?; let attempt: Int }
  private struct WeekAnswer<Rows> { let request: WeekRequest; let rows: Rows? }

  private var request: WeekRequest { WeekRequest(week: week.first?.key, attempt: attempt) }

  private var agendaFailed: Bool {
    (trips?.request == request && trips?.rows == nil) || (plans?.request == request && plans?.rows == nil)
  }

  private var loadedTrips: [CalendarTrip]? { trips?.request == request ? trips?.rows : nil }

  private var loadedPlans: [SavedDatePlan]? { plans?.request == request ? plans?.rows : nil }

  private var loaded: (trips: [CalendarTrip], plans: [SavedDatePlan])? {
    guard let tripRows = loadedTrips, let planRows = loadedPlans else { return nil }
    return (tripRows, planRows)
  }

  var body: some View {
    ScrollView {
      VStack(spacing: 14) {
        weekStrip
        dayHero
        dayAgenda
      }
      .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 24)
    }
    .foregroundStyle(palette.foreground)
    .background(palette.background.ignoresSafeArea())
    .buttonStyle(HomeChromePressStyle())
    .onReceive(NotificationCenter.default.publisher(for: .NSCalendarDayChanged).receive(on: RunLoop.main)) { _ in
      today = PlanDay.today()
    }
    .task(id: request) {
      let asked = request
      guard let range = PlanCalendar.tripRange(for: week) else { trips = WeekAnswer(request: asked, rows: []); return }
      do {
        for try await next in backend.calendarTrips(from: range.from, to: range.to) {
          try Task.checkCancellation()
          trips = WeekAnswer(request: asked, rows: next)
        }
      } catch { if !Task.isCancelled { trips = WeekAnswer(request: asked, rows: nil) } }
    }
    .task(id: request) {
      let asked = request
      guard let first = week.first, let last = week.last else { plans = WeekAnswer(request: asked, rows: []); return }
      do {
        for try await next in backend.savedDatePlans(from: first, to: last) {
          try Task.checkCancellation()
          plans = WeekAnswer(request: asked, rows: next)
        }
      } catch { if !Task.isCancelled { plans = WeekAnswer(request: asked, rows: nil) } }
    }
    .task {
      do {
        for try await next in backend.libraryCities() { cities = next }
      } catch {}
    }
    .task(id: suggestionsAttempt) {
      placesFailed = false
      do {
        for try await next in backend.savedMapPlaces() { saved = next }
      } catch { if !Task.isCancelled { placesFailed = true } }
    }
    .task(id: suggestionsAttempt) {
      visitsFailed = false
      do {
        for try await next in backend.query("placeVisits:listVisits", as: [MapVisit].self) { visits = next }
      } catch { if !Task.isCancelled { visitsFailed = true } }
    }
    .alert(copy("errors.tryAgain"), isPresented: $removeFailed) { Button(copy("common.close")) {} }
  }

  private func format(_ day: PlanDay, _ style: Date.FormatStyle) -> String {
    day.formatted(style.locale(locale))
  }

  private var agenda: PlanAgenda { PlanCalendar.agenda(for: day, trips: loadedTrips ?? [], plans: loadedPlans ?? []) }

  private var dayCity: String? {
    agenda.city ?? city.flatMap { $0.isEmpty ? nil : $0 }
  }

  private var planLink: AppLink {
    .goOut(city: dayCity, date: day)
  }

  private func remove(_ plan: SavedDatePlan) {
    Task {
      do { try await backend.deleteDatePlan(plan._id) }
      catch { Analytics.failure("date_plan_delete_failed"); removeFailed = true }
    }
  }

  private func move(_ days: Int) {
    day = day.adding(days)
  }

  private func libraryCity(_ name: String) -> LibraryCity {
    let key = PassportSection.cityKey(name)
    return cities.first { PassportSection.cityKey($0.city) == key } ?? LibraryCity(named: name)
  }

  private var weekStrip: some View {
    HStack(spacing: 0) {
      ForEach(week, id: \.self) { key in
        Button { day = key } label: { dayCell(key).frame(maxWidth: .infinity).contentShape(Rectangle()) }
          .accessibilityLabel(format(key, .dateTime.weekday(.wide).month(.wide).day()))
          .accessibilityValue(dayValue(key))
          .accessibilityAddTraits(key == day ? [.isSelected, .isButton] : .isButton)
      }
    }
    .padding(.vertical, 10).padding(.horizontal, 4)
    .pill(palette, radius: 26)
    .contentShape(Rectangle())
    .gesture(DragGesture(minimumDistance: 24).onEnded { drag in
      guard abs(drag.translation.width) > abs(drag.translation.height) else { return }
      move(drag.translation.width < 0 ? 7 : -7)
    })
    .sensoryFeedback(.selection, trigger: day)
  }

  private func dayValue(_ key: PlanDay) -> String {
    let planned = PlanCalendar.agenda(for: key, trips: loadedTrips ?? [], plans: loadedPlans ?? []).city
    return [key == today ? copy("homePlaces.today") : nil, planned].compactMap { $0 }.joined(separator: ", ")
  }

  private func dayCell(_ key: PlanDay) -> some View {
    let selected = key == day
    let planned = PlanCalendar.agenda(for: key, trips: loadedTrips ?? [], plans: loadedPlans ?? []).city
    let shape = RoundedRectangle(cornerRadius: 13, style: .continuous)
    return VStack(spacing: 6) {
      Text(format(key, .dateTime.weekday(.narrow))).font(.caption.weight(.semibold)).foregroundStyle(palette.muted)
      Text(format(key, .dateTime.day()))
        .font(.callout.weight(.bold))
        .foregroundStyle(planned != nil ? .white : selected ? palette.onAction : palette.foreground)
        .shadow(color: planned == nil ? .clear : .black.opacity(0.5), radius: 2)
        .padding(.bottom, 7)
        .frame(width: 42, height: 58, alignment: .bottom)
        .background {
          if let planned { CalendarCityCover(city: libraryCity(planned)) }
          else { shape.fill(selected ? palette.action : palette.well) }
        }
        .clipShape(shape)
        .overlay {
          if selected && planned != nil { shape.strokeBorder(Color("AccentColor"), lineWidth: 3) }
          else if key == today && !selected { shape.strokeBorder(palette.ink, lineWidth: 2) }
        }
    }
  }

  private var dayHero: some View {
    let place = dayCity
    let weekday = format(day, .dateTime.weekday(.wide))
    let kicker = day == today ? copy("homePlaces.today") + " · " + weekday : weekday
    let subtitle = agenda.trips.first.map { tripDay in
      copy("tripPlanner.dayWithDate", ["day": tripDay.day.formatted(), "date": tripDay.trip.title])
    } ?? place
    let shape = RoundedRectangle(cornerRadius: 26, style: .continuous)
    return VStack(alignment: .leading, spacing: 0) {
      HStack {
        Button { move(-1) } label: { heroChevron("chevron.left") }
          .accessibilityHidden(true)
        Spacer()
        Button { move(1) } label: { heroChevron("chevron.right") }
          .accessibilityHidden(true)
      }
      Spacer(minLength: 20)
      ViewThatFits(in: .horizontal) {
        HStack(alignment: .bottom, spacing: 10) { dayHeading(kicker: kicker, subtitle: subtitle) }
        VStack(alignment: .leading, spacing: 12) { dayHeading(kicker: kicker, subtitle: subtitle) }
      }
    }
    .foregroundStyle(.white)
    .padding(14)
    .frame(maxWidth: .infinity, minHeight: 196, alignment: .leading)
    .background { CalendarCityCover(city: place.map(libraryCity), topShade: true) }
    .clipShape(shape)
    .overlay { shape.strokeBorder(palette.stroke) }
  }

  @ViewBuilder private func dayHeading(kicker: String, subtitle: String?) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(kicker).font(.caption.weight(.bold)).textCase(.uppercase).tracking(0.8).opacity(0.9)
      Text(format(day, .dateTime.day().month(.wide)))
        .displayFont(.title)
        .accessibilityLabel(format(day, .dateTime.weekday(.wide).month(.wide).day()))
        .accessibilityAddTraits(.isHeader)
        .accessibilityAdjustableAction { direction in
          switch direction {
          case .increment: move(1)
          case .decrement: move(-1)
          @unknown default: break
          }
        }
      if let subtitle { Text(subtitle).font(.subheadline.weight(.semibold)).opacity(0.9).lineLimit(2) }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .shadow(color: .black.opacity(0.35), radius: 3)
    if day >= today { planButton.layoutPriority(1) }
  }

  private var planButton: some View {
    NavigationLink(value: planLink) {
      Label(copy("calendar.planDateOrTrip"), systemImage: "signpost.right.and.left.fill")
        .font(.subheadline.bold()).foregroundStyle(.black)
        .fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, 14).padding(.vertical, 10)
        .frame(minHeight: ShelvrStyle.hitTarget)
        .background(.white, in: Capsule())
    }
    .disabled(loaded == nil)
    .accessibilityLabel(Text(copy("calendar.planDateOrTrip")))
  }

  private func heroChevron(_ symbol: String) -> some View {
    CoverButton(symbol: symbol, size: 38, font: .system(size: 15, weight: .bold), fill: AnyShapeStyle(.black.opacity(0.45)))
      .overlay { Circle().strokeBorder(.white.opacity(0.35)).frame(width: 38, height: 38) }
      .frame(minWidth: 44, minHeight: 44)
  }

  @ViewBuilder private var dayAgenda: some View {
    let agenda = self.agenda
    ForEach(agenda.trips, id: \.trip._id) { tripDay in
      CalendarTripStops(tripDay: tripDay, city: libraryCity(tripDay.trip.city), palette: palette,
        labeled: agenda.trips.count > 1, label: agenda.label(of: tripDay, copy: copy))
    }
    ForEach(agenda.plans) { plan in
      VStack(alignment: .leading, spacing: 0) {
        ForEach(Array(plan.stops.enumerated()), id: \.offset) { index, stop in
          planStop(stop, number: index + 1, plan: plan)
        }
      }
      .padding(6)
      .pill(palette, radius: 24)
      .contextMenu {
        Button(copy("common.delete"), systemImage: "trash", role: .destructive) { removing = plan._id }
      }
      .confirmationDialog(copy("tripPlanner.deleteBody"),
        isPresented: Binding(get: { removing == plan._id }, set: { if !$0 { removing = nil } }),
        titleVisibility: .visible) {
        Button(copy("common.delete"), role: .destructive) { remove(plan) }
        Button(copy("common.cancel"), role: .cancel) {}
      }
    }
    if agendaFailed {
      Button(copy("common.retry")) { attempt += 1 }
        .font(.subheadline.weight(.semibold))
        .frame(maxWidth: .infinity).padding(.vertical, agenda.isEmpty ? 28 : 12)
    } else if loaded == nil {
      ProgressView().frame(maxWidth: .infinity).padding(.vertical, 20)
    } else if agenda.isEmpty {
      Text(copy("calendar.emptyDay"))
        .font(.subheadline).foregroundStyle(palette.muted)
        .frame(maxWidth: .infinity).padding(.vertical, 4)
      if placesFailed || visitsFailed {
        Button(copy("common.retry")) { suggestionsAttempt += 1 }
          .font(.subheadline.weight(.semibold))
          .frame(maxWidth: .infinity).padding(.vertical, 12)
      } else if let saved, let visits {
        suggestions(from: saved, visits: visits)
      }
    }
  }

  @ViewBuilder private func planStop(_ stop: SavedDatePlan.Stop, number: Int, plan: SavedDatePlan) -> some View {
    NavigationLink(value: AppLink.savedDate(plan)) {
      let time = number == 1 ? plan.time.map { TripTimeText.clock($0.minute, locale: locale) } : nil
      row(title: stop.name, subtitle: [time, stop.area.flatMap { $0.caseInsensitiveCompare(plan.city) == .orderedSame ? nil : $0 }, plan.city]
        .compactMap { $0 }.joined(separator: " · "), chevron: false) {
        CalendarStopPhoto(point: .init(latitude: stop.lat, longitude: stop.lng), number: number, color: palette.action,
          onColor: palette.onAction)
      }
    }
  }

  @ViewBuilder private func suggestions(from saved: [MapPlace], visits: [MapVisit]) -> some View {
    let picks = MapPlace.suggestions(saved: saved, visits: visits, city: city, limit: 4)
    if picks.isEmpty {
      if saved.isEmpty, let link = AppLink("/add-spots") {
        NavigationLink(value: link) {
          row(title: copy("addSheet.title"), subtitle: nil, chevron: true) {
            Image(systemName: "plus").font(.system(size: 20, weight: .semibold)).foregroundStyle(palette.primaryText)
              .frame(maxWidth: .infinity, maxHeight: .infinity).background(palette.well)
          }
        }
        .padding(6)
        .pill(palette, radius: 24)
      }
    } else {
      let visited = MapVisit.visitedIDs(visits, among: saved)
      Text(copy("calendar.fromYourSaves"))
        .font(.footnote.weight(.semibold)).foregroundStyle(palette.muted)
        .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 4)
        .accessibilityAddTraits(.isHeader)
      LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12), count: type.isAccessibilitySize ? 1 : 2), spacing: 12) {
        ForEach(picks) { place in
          if case let .saved(itemID) = place.source {
            NavigationLink(value: AppLink.item(itemID)) {
              CalendarPlaceCard(place: place, detail: place.listDetail(visited: visited.contains(place.id), copy: copy),
                palette: palette)
            }
          }
        }
      }
    }
  }

  private func row(title: String, subtitle: String?, chevron: Bool, @ViewBuilder tile: () -> some View) -> some View {
    calendarRow(title: title, subtitle: subtitle, chevron: chevron, palette: palette, tile: tile)
  }
}

@MainActor private func calendarRow(
  title: String, subtitle: String?, chevron: Bool, palette: HomeChromePalette, @ViewBuilder tile: () -> some View
) -> some View {
  TileRow(title: title, subtitle: subtitle, palette: palette, tile: tile) {
    if chevron {
      Image(systemName: "chevron.right").font(.system(size: 13, weight: .bold)).foregroundStyle(palette.muted)
        .accessibilityHidden(true)
    }
  }
  .padding(6)
  .contentShape(Rectangle())
  .accessibilityElement(children: .combine)
}

private struct CalendarTripStops: View {
  let tripDay: CalendarTripDay
  let city: LibraryCity
  let palette: HomeChromePalette
  var labeled = false
  let label: String
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.locale) private var locale
  @State private var timeline: TripDayTimeline?

  private var subtitle: String {
    copy("tripPlanner.dayWithDate", ["day": tripDay.day.formatted(), "date": label])
  }

  var body: some View {
    if let link = AppLink("/trip-plan/" + tripDay.trip._id) {
      NavigationLink(value: link) {
        VStack(spacing: 0) {
          if let timeline, !timeline.stops.isEmpty {
            if labeled {
              Label(subtitle, systemImage: "airplane")
                .font(.footnote.weight(.semibold)).foregroundStyle(palette.tripDay(tripDay.day))
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 8).padding(.top, 6).padding(.bottom, 2)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(subtitle)
                .accessibilityAddTraits(.isHeader)
            }
            ForEach(Array(timeline.stops.enumerated()), id: \.element.id) { index, timed in
              TileRow(title: timed.stop.name, subtitle: timed.stop.area ?? subtitle, palette: palette) {
                CalendarStopPhoto(point: .init(latitude: timed.stop.lat, longitude: timed.stop.lng), number: index + 1,
                  color: palette.tripDay(tripDay.day), onColor: palette.onTripDay)
              } trailing: {
                Text(TripTimeText.clock(timed.start, locale: locale))
                  .font(.caption.weight(.bold)).monospacedDigit().foregroundStyle(palette.muted)
              }
              .padding(6)
              .contentShape(Rectangle())
              .accessibilityElement(children: .combine)
            }
          } else {
            calendarRow(title: tripDay.trip.title, subtitle: subtitle, chevron: true, palette: palette) {
              CalendarCityCover(city: city)
            }
          }
        }
        .padding(6)
        .pill(palette, radius: 24)
      }
      .task(id: "\(tripDay.trip._id)-\(tripDay.day)") {
        timeline = nil
        do {
          for try await trip in backend.cityTrip(tripDay.trip._id) {
            timeline = trip.map { $0.timeline(for: tripDay.day) }
          }
        } catch {}
      }
    }
  }
}

private struct CalendarCityCover: View {
  let city: LibraryCity?
  var topShade = false

  var body: some View {
    LinearGradient(colors: [Color("AccentColor"), Color(red: 0.35, green: 0.23, blue: 0.07)],
      startPoint: .topLeading, endPoint: .bottomTrailing)
      .overlay { if let city { LibraryCityPhoto(city: city, sceneryOnly: true) } }
      .overlay {
        LinearGradient(stops: [
          .init(color: .black.opacity(topShade ? 0.2 : 0), location: 0),
          .init(color: .clear, location: topShade ? 0.3 : 0.35),
          .init(color: .black.opacity(topShade ? 0.78 : 0.62), location: 1),
        ], startPoint: .top, endPoint: .bottom)
      }
      .clipped()
      .allowsHitTesting(false)
      .accessibilityHidden(true)
  }
}

private struct CalendarPlaceCard: View {
  let place: MapPlace
  let detail: String?
  let palette: HomeChromePalette
  @Environment(\.dynamicTypeSize) private var type
  @State private var image: UIImage?

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
    VStack(alignment: .leading, spacing: 2) {
      Text(place.name).font(.headline.bold()).lineLimit(type.isAccessibilitySize ? nil : 2)
        .multilineTextAlignment(.leading)
      if let detail { Text(detail).font(.caption.weight(.semibold)).opacity(0.9).lineLimit(1) }
    }
    .foregroundStyle(.white).shadow(color: .black.opacity(0.45), radius: 2)
    .padding(11)
    .frame(maxWidth: .infinity, minHeight: type.isAccessibilitySize ? 150 : 118, alignment: .bottomLeading)
    .background {
      ZStack {
        LinearGradient(colors: [palette.muted, palette.shadow], startPoint: .topLeading, endPoint: .bottomTrailing)
        photo
        LinearGradient(colors: [.clear, .black.opacity(0.72)], startPoint: .center, endPoint: .bottom)
      }
      .clipped()
      .allowsHitTesting(false)
      .accessibilityHidden(true)
    }
    .clipShape(shape)
    .overlay { shape.strokeBorder(palette.border) }
    .contentShape(shape)
    .accessibilityElement(children: .combine)
  }

  private var photo: some View {
    Color.clear
      .overlay {
        if let image { Image(uiImage: image).resizable().scaledToFill() } else { kindSymbol }
      }
      .task(id: place.id) {
        image = nil
        if let url = place.photo, let data = await SavedThumbnail.load(url, pixels: 480), let loaded = UIImage(data: data) {
          if !Task.isCancelled { image = loaded }
          return
        }
        let loaded = await PlacePhotos.shared.photo(for: .lookAround(place, size: 240))
        if !Task.isCancelled { image = loaded }
      }
  }

  private var kindSymbol: some View {
    Image(systemName: MapPinPalette.primaryKind(for: place)?.mapSymbol ?? "mappin")
      .font(.system(size: 26, weight: .semibold)).foregroundStyle(.white.opacity(0.7))
      .padding(.bottom, 30)
      .accessibilityHidden(true)
  }
}

private struct CalendarStopPhoto: View {
  let point: CLLocationCoordinate2D
  let number: Int
  let color: Color
  let onColor: Color
  @State private var image: UIImage?

  var body: some View {
    let source = PlacePhotos.Source.spot(point)
    Color.clear
      .overlay {
        if let image = image ?? PlacePhotos.shared.cached(source) { Image(uiImage: image).resizable().scaledToFill() }
        else {
          color.opacity(0.12).overlay {
            PlacePinGlyph().foregroundStyle(color)
          }
        }
      }
      .overlay(alignment: .topLeading) {
        PlanStopBadge(number: number, color: color, onColor: onColor)
          .padding(4)
      }
      .task(id: source.id) {
        image = PlacePhotos.shared.cached(source)
        let loaded = await PlacePhotos.shared.photo(for: source)
        if !Task.isCancelled { image = loaded }
      }
  }
}
