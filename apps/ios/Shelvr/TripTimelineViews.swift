import ShelvrInbox
import ShelvrKit
import SwiftUI

enum TripTimeText {
  static func clock(_ minutes: Int, locale: Locale) -> String {
    let date = Date(timeIntervalSince1970: TimeInterval((((minutes % 1440) + 1440) % 1440) * 60))
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = .gmt
    return date.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: locale, calendar: calendar, timeZone: .gmt))
  }

  static func range(_ start: Int, _ end: Int, locale: Locale) -> String {
    let wrap = { (minutes: Int) in Date(timeIntervalSince1970: TimeInterval((((minutes % 1440) + 1440) % 1440) * 60)) }
    let from = wrap(start)
    let to = max(wrap(end), from)
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = .gmt
    return (from..<to).formatted(Date.IntervalFormatStyle(date: .omitted, time: .shortened, locale: locale, calendar: calendar, timeZone: .gmt))
  }

  static func length(_ minutes: Int, locale: Locale) -> String {
    Duration.seconds(minutes * 60).formatted(.units(allowed: [.hours, .minutes], width: .narrow).locale(locale))
  }

  static func distance(_ km: Double, locale: Locale) -> String {
    Measurement(value: km, unit: UnitLength.kilometers)
      .formatted(.measurement(width: .abbreviated, usage: .road, numberFormatStyle: .number.precision(.fractionLength(0...1))).locale(locale))
  }

  static func date(_ minutes: Int) -> Date {
    Date(timeIntervalSince1970: TimeInterval(minutes * 60))
  }

  static func minutes(_ date: Date) -> Int {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = .gmt
    let parts = calendar.dateComponents([.hour, .minute], from: date)
    return (parts.hour ?? 0) * 60 + (parts.minute ?? 0)
  }
}

struct TripDayHeader: View {
  let day: TripDayTimeline
  let count: Int
  let saving: Bool
  let saved: Int?
  let setStart: (Int) -> Void

  @Environment(\.copy) private var copy
  @Environment(\.locale) private var locale
  @Environment(\.palette) private var palette
  @State private var draft = TripStartDraft()

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(summary).font(.subheadline.weight(.semibold)).foregroundStyle(palette.muted)
      HStack {
        Label(copy("tripTimeline.dayStarts"), systemImage: "sunrise").font(.subheadline.weight(.semibold))
        Spacer()
        DatePicker(copy("tripTimeline.dayStarts"), selection: Binding(
          get: { TripTimeText.date(draft.shown(stored: day.start)) },
          set: { draft.choose(TripTimeText.minutes($0)) }
        ), displayedComponents: .hourAndMinute)
        .labelsHidden()
        .environment(\.timeZone, .gmt)
      }
      if day.lateCount > 0 {
        Label(copy("tripTimeline.runsLate", count: day.lateCount), systemImage: "exclamationmark.triangle.fill")
          .font(.footnote.weight(.semibold)).foregroundStyle(palette.primaryText)
      }
    }
    .foregroundStyle(palette.foreground)
    .padding(.horizontal, 20).padding(.vertical, 8)
    .task(id: draft.pending) {
      guard draft.pending != nil else { return }
      try? await Task.sleep(for: .milliseconds(700))
      guard !Task.isCancelled, let start = draft.send() else { return }
      setStart(start)
    }
    .onChange(of: saving) { _, now in
      if !now { draft.settle(saved: saved, stored: day.start) }
    }
    .onChange(of: day.start) { _, start in draft.storedChanged(to: start) }
    .onDisappear { if let start = draft.send() { setStart(start) } }
  }

  private var summary: String {
    let places = copy("passport.placesCount", count: count)
    return day.km < 0.1 ? places : [TripTimeText.distance(day.km, locale: locale), places].joined(separator: " · ")
  }
}

struct TripLegLabel: View {
  let leg: TripLeg

  @Environment(\.copy) private var copy
  @Environment(\.locale) private var locale
  @Environment(\.palette) private var palette

  var body: some View {
    let time = TripTimeText.length(leg.minutes, locale: locale)
    HStack(spacing: 4) {
      Image(systemName: leg.mode == .walk ? "figure.walk" : "car.fill").font(.caption2)
      Text(time).font(.caption.weight(.semibold).monospacedDigit())
    }
    .foregroundStyle(palette.muted)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(copy(leg.mode == .walk ? "tripTimeline.walk" : "tripTimeline.ride", ["time": time]))
  }
}

struct TripFreeTime: View {
  let until: Int
  let leg: TripLeg?
  let day: Int

  @Environment(\.copy) private var copy
  @Environment(\.locale) private var locale

  var body: some View {
    let label = copy("tripTimeline.freeTime", ["clock": TripTimeText.clock(until, locale: locale)])
    TripTravelGap(leg: leg, day: day) {
      HStack(spacing: 6) {
        Image(systemName: "cup.and.saucer").font(.caption)
        Text(label).font(.caption.weight(.medium))
      }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(label)
    }
    .accessibilityElement(children: .combine)
  }
}

enum TripCard {
  static let margin: CGFloat = 16
  static let photo: CGFloat = 52
  static let inset: CGFloat = 10
}

struct TripTravelGap<Note: View>: View {
  let leg: TripLeg?
  let day: Int
  @ViewBuilder var note: Note

  @Environment(\.palette) private var palette

  var body: some View {
    HStack(spacing: 10) {
      TripDots().stroke(palette.tripDay(day), style: StrokeStyle(lineWidth: 3, lineCap: .round, dash: [0.1, 7]))
        .frame(width: TripCard.photo, height: 30)
        .accessibilityHidden(true)
      if let leg {
        TripLegLabel(leg: leg)
          .padding(.horizontal, 10).padding(.vertical, 5)
          .background(palette.frame, in: Capsule())
          .overlay { Capsule().strokeBorder(palette.border) }
      }
      note
    }
    .foregroundStyle(palette.muted)
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.leading, TripCard.margin + TripCard.inset)
  }
}

private nonisolated struct TripDots: Shape {
  func path(in rect: CGRect) -> Path {
    Path { path in
      path.move(to: CGPoint(x: rect.midX, y: rect.minY + 2))
      path.addLine(to: CGPoint(x: rect.midX, y: rect.maxY - 2))
    }
  }
}

struct TripStopChips: View {
  let stop: CityTrip.Stop
  let timing: TripTimelineStop
  let city: String
  let setLength: (Int?) -> Void

  @Environment(\.copy) private var copy
  @Environment(\.locale) private var locale
  @Environment(\.palette) private var palette

  var body: some View {
    let time = TripTimeText.length(timing.minutes, locale: locale)
    HStack(spacing: 6) {
      Menu {
        Picker(copy("tripTimeline.length"), selection: Binding(
          get: { stop.minutes ?? 0 },
          set: { setLength($0 == 0 ? nil : $0) }
        )) {
          Text(copy("tripTimeline.suggestedLength", ["time": TripTimeText.length(TripTimeline.suggestedMinutes(for: stop), locale: locale)])).tag(0)
          ForEach(TripTimeline.durationChoices(keeping: stop.minutes), id: \.self) { Text(TripTimeText.length($0, locale: locale)).tag($0) }
        }
      } label: {
        chip { Label(time, systemImage: "clock").labelStyle(.titleAndIcon) }
      }
      .accessibilityLabel(copy("tripTimeline.lengthLabel", ["name": stop.name, "time": time]))
      if let category = copy.placeCategory(stop.category) {
        chip { Text([stop.mapPlace(in: city).emoji, category].compactMap { $0 }.joined(separator: " ")) }
          .accessibilityLabel(category)
      }
    }
  }

  private func chip(@ViewBuilder _ content: () -> some View) -> some View {
    content()
      .font(.caption.weight(.semibold)).lineLimit(1)
      .foregroundStyle(palette.foreground)
      .padding(.horizontal, 10).frame(minHeight: 28)
      .background(palette.frame, in: Capsule())
      .overlay { Capsule().strokeBorder(palette.border) }
  }
}
