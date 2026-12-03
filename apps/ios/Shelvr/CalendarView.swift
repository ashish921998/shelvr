import ShelvrKit
import SwiftUI

struct CalendarView: View {
  let palette: HomeChromePalette
  let city: String?
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.locale) private var locale
  @State private var today = PlanCalendar.key(.now)
  @State private var day = PlanCalendar.key(.now)
  @State private var trips: [CalendarTrip] = []
  @State private var plans: [SavedDatePlan] = []
  @State private var cities: [LibraryCity] = []
  @State private var tripsFailed = false
  @State private var plansFailed = false
  @State private var attempt = 0

  private var week: [String] { PlanCalendar.week(containing: day) }
  private var tripDays: [CalendarTripDay] { PlanCalendar.trips(on: day, in: trips) }
  private var dayPlans: [SavedDatePlan] { plans.filter { $0.date == day } }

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
      today = PlanCalendar.key(.now)
    }
    .task(id: [week.first, String(attempt)]) {
      guard let range = PlanCalendar.tripRange(for: week) else { return }
      tripsFailed = false
      do {
        for try await next in backend.calendarTrips(from: range.from, to: range.to) { trips = next }
      } catch { if !Task.isCancelled { tripsFailed = true } }
    }
    .task(id: [week.first, String(attempt)]) {
      guard let first = week.first, let last = week.last else { return }
      plansFailed = false
      do {
        for try await next in backend.savedDatePlans(from: first, to: last) { plans = next }
      } catch { if !Task.isCancelled { plans = []; plansFailed = true } }
    }
    .task {
      do {
        for try await next in backend.query("items:listCities", as: [LibraryCity].self) { cities = next }
      } catch {}
    }
  }

  private func format(_ key: String, _ style: Date.FormatStyle) -> String {
    guard let date = PlanCalendar.date(key) else { return key }
    var style = style.locale(locale)
    style.timeZone = .gmt
    return date.formatted(style)
  }

  private var planLink: AppLink? {
    var parts = URLComponents()
    parts.queryItems = [URLQueryItem(name: "date", value: day)]
    if let city, !city.isEmpty {
      parts.path = "/date-plan"
      parts.queryItems?.insert(URLQueryItem(name: "city", value: city), at: 0)
    } else { parts.path = "/go-out" }
    return parts.string.flatMap { AppLink($0) }
  }

  private func move(_ days: Int) {
    if let next = PlanCalendar.adding(days, to: day) { day = next }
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
      withAnimation(.snappy) { move(drag.translation.width < 0 ? 7 : -7) }
    })
    .sensoryFeedback(.selection, trigger: day)
  }

  private func dayCell(_ key: String) -> some View {
    let selected = key == day
    let city = PlanCalendar.trips(on: key, in: trips).first.flatMap { trip in cities.first { $0.city == trip.trip.city } }
    let hasPlan = plans.contains { $0.date == key } || !PlanCalendar.trips(on: key, in: trips).isEmpty
    return VStack(spacing: 6) {
      Text(format(key, .dateTime.weekday(.narrow))).font(.caption.weight(.semibold)).foregroundStyle(palette.muted)
      Text(format(key, .dateTime.day()))
        .font(.callout.weight(.bold))
        .foregroundStyle(selected ? palette.onInk : city == nil ? palette.foreground : .white)
        .shadow(color: city == nil || selected ? .clear : .black.opacity(0.5), radius: 2)
        .frame(width: 40, height: 40)
        .background {
          if selected { Circle().fill(palette.ink) }
          else if let city {
            LibraryCityPhoto(city: city).clipShape(Circle()).overlay(Circle().fill(.black.opacity(0.15)))
          }
        }
        .overlay { if key == today && !selected { Circle().strokeBorder(palette.ink, lineWidth: 2) } }
      Circle().fill(hasPlan && city == nil ? palette.ink : .clear).frame(width: 5, height: 5)
    }
  }

  private var dayCard: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack {
        Button { withAnimation(.snappy) { move(-1) } } label: { chevron("chevron.left") }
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
        Button { withAnimation(.snappy) { move(1) } } label: { chevron("chevron.right") }
          .accessibilityHidden(true)
      }
      if day >= today, let link = planLink {
        NavigationLink(value: link) {
          row(title: copy("homePlaces.planDate"), subtitle: nil, chevron: true) {
            Image(systemName: "figure.walk").font(.system(size: 20, weight: .semibold))
              .foregroundStyle(palette.onInk)
              .frame(maxWidth: .infinity, maxHeight: .infinity).background(palette.ink)
          }
        }
        .simultaneousGesture(TapGesture().onEnded {
          if city?.isEmpty == false { Analytics.capture("city_plan_started", ["kind": "date", "from": "direct"]) }
        })
      }
      ForEach(tripDays, id: \.trip._id) { tripDay in
        CalendarTripStops(tripDay: tripDay, city: cities.first { $0.city == tripDay.trip.city }, palette: palette)
      }
      ForEach(dayPlans) { plan in
        ForEach(Array(plan.stops.enumerated()), id: \.offset) { _, stop in
          planStop(stop, city: plan.city)
        }
      }
      if tripsFailed || plansFailed {
        Button(copy("common.retry")) { attempt += 1 }
          .font(.subheadline.weight(.semibold))
          .frame(maxWidth: .infinity).padding(.vertical, 28)
      } else if tripDays.isEmpty && dayPlans.isEmpty {
        Text(copy("calendar.emptyDay"))
          .font(.subheadline).foregroundStyle(palette.muted)
          .frame(maxWidth: .infinity).padding(.vertical, 28)
      }
    }
    .padding(12)
    .pill(palette, radius: 32)
  }

  @ViewBuilder private func planStop(_ stop: SavedDatePlan.Stop, city: String) -> some View {
    if let path = city.addingPercentEncoding(withAllowedCharacters: .alphanumerics), let link = AppLink("/city/" + path) {
      NavigationLink(value: link) {
        row(title: stop.name, subtitle: [stop.area, city].compactMap { $0 }.joined(separator: " · "), chevron: false) {
          Image(systemName: "figure.walk").font(.system(size: 18, weight: .semibold)).foregroundStyle(palette.primaryText)
            .frame(maxWidth: .infinity, maxHeight: .infinity).background(palette.background)
        }
      }
    }
  }

  private func chevron(_ symbol: String) -> some View {
    Image(systemName: symbol).font(.system(size: 15, weight: .bold))
      .frame(width: 44, height: 44)
      .background(palette.background, in: Circle())
  }

  private func row(title: String, subtitle: String?, chevron: Bool, @ViewBuilder tile: () -> some View) -> some View {
    CalendarRow(title: title, subtitle: subtitle, chevron: chevron, palette: palette, tile: tile)
  }
}

struct CalendarRow<Tile: View>: View {
  let title: String
  let subtitle: String?
  let chevron: Bool
  let palette: HomeChromePalette
  @ViewBuilder let tile: Tile

  var body: some View {
    HStack(spacing: 12) {
      tile
        .frame(width: 52, height: 52)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 2) {
        Text(title).font(.subheadline.bold()).lineLimit(2)
        if let subtitle, !subtitle.isEmpty {
          Text(subtitle).font(.caption.weight(.semibold)).foregroundStyle(palette.muted).lineLimit(1)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      if chevron {
        Image(systemName: "chevron.right").font(.system(size: 13, weight: .bold)).foregroundStyle(palette.muted)
          .accessibilityHidden(true)
      }
    }
    .padding(6)
    .contentShape(Rectangle())
    .accessibilityElement(children: .combine)
  }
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
              CalendarRow(title: stop.name, subtitle: subtitle, chevron: false, palette: palette) { cover }
            }
          } else {
            CalendarRow(title: tripDay.trip.name ?? tripDay.trip.city, subtitle: subtitle, chevron: true, palette: palette) { cover }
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
        .frame(maxWidth: .infinity, maxHeight: .infinity).background(palette.background)
    }
  }
}
