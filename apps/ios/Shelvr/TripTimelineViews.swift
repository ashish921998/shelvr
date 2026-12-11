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
  @State private var pending: Int?
  @State private var sent: Int?
  @State private var waiting: Int?

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(summary).font(.subheadline.weight(.semibold)).foregroundStyle(palette.muted)
      HStack {
        Label(copy("tripTimeline.dayStarts"), systemImage: "sunrise").font(.subheadline.weight(.semibold))
        Spacer()
        DatePicker(copy("tripTimeline.dayStarts"), selection: Binding(
          get: { TripTimeText.date(pending ?? day.start) },
          set: { pending = TripTimeText.minutes($0) }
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
    .task(id: pending) {
      guard let pending else { return }
      try? await Task.sleep(for: .milliseconds(700))
      guard !Task.isCancelled, pending != sent, pending != waiting else { return }
      waiting = nil
      sent = pending
      setStart(pending)
    }
    .onChange(of: saving) { _, now in
      guard !now, let sent else { return }
      self.sent = nil
      guard pending == sent else { return }
      if saved == sent, day.start != sent { waiting = sent } else { pending = nil }
    }
    .onChange(of: day.start) {
      if let waiting, pending == waiting, !saving { pending = nil }
      waiting = nil
    }
    .onDisappear { if let pending, pending != sent, pending != waiting { sent = pending; setStart(pending) } }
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
  var leg: TripLeg?

  @Environment(\.copy) private var copy
  @Environment(\.locale) private var locale
  @Environment(\.palette) private var palette

  var body: some View {
    let label = copy("tripTimeline.freeTime", ["clock": TripTimeText.clock(until, locale: locale)])
    HStack(spacing: 4) {
      Group { if let leg { TripLegLabel(leg: leg) } }
        .frame(width: 64, alignment: .trailing)
      HStack(spacing: 6) {
        Image(systemName: "cup.and.saucer").font(.caption)
        Text(label).font(.caption.weight(.medium))
      }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(label)
    }
    .foregroundStyle(palette.muted)
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.leading, 12).padding(.vertical, 4)
    .accessibilityElement(children: .combine)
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
      if let category = categoryLabel {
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

  private var categoryLabel: String? {
    guard let category = stop.category, let first = category.first else { return nil }
    let key = "placeCategory." + first.lowercased() + category.dropFirst()
    let label = copy(key)
    return label == key ? nil : label
  }
}
