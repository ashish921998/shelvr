import ShelvrKit
import SwiftUI

struct CalendarView: View {
  let palette: HomeChromePalette
  let city: String?
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.locale) private var locale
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

  private var week: [PlanDay] { day.week }

  private struct WeekRequest: Hashable { let week: String?; let attempt: Int }
  private struct WeekAnswer<Rows> { let request: WeekRequest; let rows: Rows? }

  private var request: WeekRequest { WeekRequest(week: week.first?.key, attempt: attempt) }

  private var agendaFailed: Bool {
    (trips?.request == request && trips?.rows == nil) || (plans?.request == request && plans?.rows == nil)
  }

  private var loaded: (trips: [CalendarTrip], plans: [SavedDatePlan])? {
    guard trips?.request == request, plans?.request == request,
      let tripRows = trips?.rows, let planRows = plans?.rows else { return nil }
    return (tripRows, planRows)
  }

  var body: some View {
    ScrollView {
      VStack(spacing: 16) {
        weekStrip
        dayCard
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

  private var planLink: AppLink {
    if let city, !city.isEmpty { .datePlan(city: city, date: day) } else { .goOut(date: day) }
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

  private var weekStrip: some View {
    HStack(spacing: 0) {
      ForEach(week, id: \.self) { key in
        Button { day = key } label: { dayCell(key).frame(maxWidth: .infinity).contentShape(Rectangle()) }
          .accessibilityLabel(format(key, .dateTime.weekday(.wide).month(.wide).day()))
          .accessibilityAddTraits(key == day ? [.isSelected, .isButton] : .isButton)
      }
    }
    .padding(.vertical, 12).padding(.horizontal, 4)
    .pill(palette, radius: 28)
    .contentShape(Rectangle())
    .gesture(DragGesture(minimumDistance: 24).onEnded { drag in
      guard abs(drag.translation.width) > abs(drag.translation.height) else { return }
      move(drag.translation.width < 0 ? 7 : -7)
    })
    .sensoryFeedback(.selection, trigger: day)
  }

  private func dayCell(_ key: PlanDay) -> some View {
    let selected = key == day
    let agenda = loaded.map { PlanCalendar.agenda(for: key, trips: $0.trips, plans: $0.plans) }
    let city = agenda?.trips.first.flatMap { trip in cities.first { $0.city == trip.trip.city } }
    let hasPlan = agenda?.isEmpty == false
    return VStack(spacing: 6) {
      Text(format(key, .dateTime.weekday(.narrow))).font(.caption.weight(.semibold)).foregroundStyle(palette.muted)
      Text(format(key, .dateTime.day()))
        .font(.callout.weight(.bold))
        .foregroundStyle(selected ? palette.onAction : city == nil ? palette.foreground : .white)
        .shadow(color: city == nil || selected ? .clear : .black.opacity(0.5), radius: 2)
        .frame(width: 40, height: 40)
        .background {
          if selected { Circle().fill(palette.action) }
          else if let city {
            LibraryCityPhoto(city: city).clipShape(Circle()).overlay(Circle().fill(.black.opacity(0.15)))
          }
        }
        .overlay { if key == today && !selected { Circle().strokeBorder(palette.ink, lineWidth: 2) } }
      Circle().fill(hasPlan && city == nil ? palette.ink : .clear).frame(width: 5, height: 5)
    }
  }

  private var dayCard: some View {
    let agenda = loaded.map { PlanCalendar.agenda(for: day, trips: $0.trips, plans: $0.plans) }
    return VStack(alignment: .leading, spacing: 10) {
      HStack {
        Button { move(-1) } label: { chevron("chevron.left") }
          .accessibilityHidden(true)
        Spacer(minLength: 4)
        Text(format(day, .dateTime.weekday(.wide).month(.wide).day()))
          .font(.headline).multilineTextAlignment(.center)
          .accessibilityAddTraits(.isHeader)
          .accessibilityAdjustableAction { direction in
            switch direction {
            case .increment: move(1)
            case .decrement: move(-1)
            @unknown default: break
            }
          }
        Spacer(minLength: 4)
        Button { move(1) } label: { chevron("chevron.right") }
          .accessibilityHidden(true)
      }
      if day >= today {
        NavigationLink(value: planLink) {
          row(title: copy("homePlaces.planDate"), subtitle: nil, chevron: true) {
            Image(systemName: "figure.walk").font(.system(size: 20, weight: .semibold))
              .foregroundStyle(palette.onAction)
              .frame(maxWidth: .infinity, maxHeight: .infinity).background(palette.action)
          }
        }
        .simultaneousGesture(TapGesture().onEnded {
          if city?.isEmpty == false { Analytics.capture("city_plan_started", ["kind": "date", "from": "direct"]) }
        })
      }
      if agendaFailed {
        Button(copy("common.retry")) { attempt += 1 }
          .font(.subheadline.weight(.semibold))
          .frame(maxWidth: .infinity).padding(.vertical, 28)
      } else if let agenda {
        ForEach(agenda.trips, id: \.trip._id) { tripDay in
          CalendarTripStops(tripDay: tripDay, city: cities.first { $0.city == tripDay.trip.city }, palette: palette)
        }
        ForEach(agenda.plans) { plan in
          VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(plan.stops.enumerated()), id: \.offset) { _, stop in
              planStop(stop, city: plan.city)
            }
          }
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
        if agenda.isEmpty {
          Text(copy("calendar.emptyDay"))
            .font(.subheadline).foregroundStyle(palette.muted)
            .frame(maxWidth: .infinity).padding(.vertical, 20)
          if placesFailed || visitsFailed {
            Button(copy("common.retry")) { suggestionsAttempt += 1 }
              .font(.subheadline.weight(.semibold))
              .frame(maxWidth: .infinity).padding(.vertical, 12)
          } else if let saved, let visits {
            suggestions(from: saved, visits: visits)
          }
        }
      } else {
        ProgressView().frame(maxWidth: .infinity).padding(.vertical, 20)
      }
    }
    .padding(12)
    .pill(palette, radius: 32)
  }

  @ViewBuilder private func planStop(_ stop: SavedDatePlan.Stop, city: String) -> some View {
    let link = AppLink.city(city)
    NavigationLink(value: link) {
      row(title: stop.name, subtitle: [stop.area, city].compactMap { $0 }.joined(separator: " · "), chevron: false) {
        Image(systemName: "figure.walk").font(.system(size: 18, weight: .semibold)).foregroundStyle(palette.primaryText)
          .frame(maxWidth: .infinity, maxHeight: .infinity).background(palette.well)
      }
    }
  }

  @ViewBuilder private func suggestions(from saved: [MapPlace], visits: [MapVisit]) -> some View {
    let picks = MapPlace.suggestions(saved: saved, visits: visits, city: city)
    if picks.isEmpty {
      if saved.isEmpty, let link = AppLink("/add-spots") {
        NavigationLink(value: link) {
          row(title: copy("addSheet.title"), subtitle: nil, chevron: true) {
            Image(systemName: "plus").font(.system(size: 20, weight: .semibold)).foregroundStyle(palette.primaryText)
              .frame(maxWidth: .infinity, maxHeight: .infinity).background(palette.well)
          }
        }
      }
    } else {
      let visited = MapVisit.visitedIDs(visits, among: saved)
      Text(copy("calendar.fromYourSaves"))
        .font(.footnote.weight(.semibold)).foregroundStyle(palette.muted)
        .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 6)
        .accessibilityAddTraits(.isHeader)
      ForEach(picks) { place in
        if case let .saved(itemID) = place.source {
          NavigationLink(value: AppLink.item(itemID)) {
            row(title: place.name, subtitle: copy(visited.contains(place.id) ? "passport.wentNoDate" : "passport.wantToGo"),
              chevron: true) { MapPlaceThumbnail(place: place, palette: palette) }
          }
        }
      }
    }
  }

  private func chevron(_ symbol: String) -> some View {
    Image(systemName: symbol).font(.system(size: 15, weight: .bold))
      .frame(width: 44, height: 44)
      .background(palette.well, in: Circle())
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
  let city: LibraryCity?
  let palette: HomeChromePalette
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @State private var stops: [CityTrip.Stop]?

  private var subtitle: String {
    copy("tripPlanner.dayWithDate", ["day": tripDay.day.formatted(), "date": tripDay.trip.name ?? tripDay.trip.city])
  }

  var body: some View {
    if let link = AppLink("/trip-plan/" + tripDay.trip._id) {
      NavigationLink(value: link) {
        VStack(spacing: 0) {
          if let stops, !stops.isEmpty {
            ForEach(stops) { stop in
              calendarRow(title: stop.name, subtitle: subtitle, chevron: false, palette: palette) { cover }
            }
          } else {
            calendarRow(title: tripDay.trip.name ?? tripDay.trip.city, subtitle: subtitle, chevron: true, palette: palette) { cover }
          }
        }
      }
      .task(id: "\(tripDay.trip._id)-\(tripDay.day)") {
        stops = nil
        do {
          for try await trip in backend.cityTrip(tripDay.trip._id) {
            let index = tripDay.day - 1
            stops = trip.flatMap { $0.days.indices.contains(index) ? $0.days[index] : nil } ?? []
          }
        } catch {}
      }
    }
  }

  @ViewBuilder private var cover: some View {
    if let city { LibraryCityPhoto(city: city) }
    else {
      Image(systemName: "airplane").font(.system(size: 18, weight: .semibold)).foregroundStyle(palette.primaryText)
        .frame(maxWidth: .infinity, maxHeight: .infinity).background(palette.well)
    }
  }
}
