import MapKit
import ShelvrKit
import SwiftUI

struct DateStopCard: View {
  let number: Int
  let name: String
  let detail: String?
  let source: String?
  let kind: PlaceKind
  let emoji: String
  let point: CLLocationCoordinate2D
  var swapLabel: String?
  var swap: (() -> Void)?
  let openMaps: () -> Void
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.dynamicTypeSize) private var size

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: ShelvrStyle.Radius.card, style: .continuous)
    let layout = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: ShelvrStyle.Space.row))
      : AnyLayout(HStackLayout(alignment: .center, spacing: ShelvrStyle.Space.row))
    layout {
      Button(action: openMaps) {
        HStack(spacing: ShelvrStyle.Space.row) {
          DateStopPhoto(point: point, kind: kind, emoji: emoji)
            .frame(width: ShelvrStyle.tileSide + ShelvrStyle.Space.inset, height: ShelvrStyle.tileSide + ShelvrStyle.Space.inset)
            .clipShape(.rect(cornerRadius: ShelvrStyle.Radius.tile, style: .continuous))
            .overlay(alignment: .topLeading) {
              PlanStopBadge(number: number, color: palette.ink, onColor: palette.onInk)
                .offset(x: -ShelvrStyle.Space.tight, y: -ShelvrStyle.Space.tight)
            }
          VStack(alignment: .leading, spacing: 2) {
            if let source { Text(source).font(.caption.bold()).foregroundStyle(palette.primaryText) }
            Text(name).font(.headline).foregroundStyle(palette.foreground)
            if let detail { Text(detail).font(.subheadline).foregroundStyle(palette.muted).lineLimit(2) }
          }
          .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
          .frame(maxWidth: .infinity, alignment: .leading)
        }
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityLabel(Text([copy("datePlan.stop", ["number": "\(number)"]), name, source, detail].compactMap { $0 }.joined(separator: ", ")))
      .accessibilityHint(Text(copy("plan.openMapsFor", ["name": name])))
      if let swap, let swapLabel {
        Button(action: swap) {
          Label(copy("datePlan.change"), systemImage: "arrow.triangle.2.circlepath")
            .labelStyle(.iconOnly).font(.body.weight(.semibold))
            .frame(minWidth: ShelvrStyle.hitTarget, minHeight: ShelvrStyle.hitTarget)
        }
        .buttonStyle(.bordered).buttonBorderShape(.circle).tint(palette.primaryText)
        .accessibilityLabel(Text(swapLabel))
      }
    }
    .padding(ShelvrStyle.Space.row)
    .background { shape.fill(palette.surface) }
    .overlay { shape.strokeBorder(palette.border) }
  }
}

struct DateStopPhoto: View {
  let point: CLLocationCoordinate2D
  let kind: PlaceKind
  let emoji: String
  @State private var image: UIImage?

  var body: some View {
    let source = PlacePhotos.Source.spot(point)
    Group {
      if let image = image ?? PlacePhotos.shared.cached(source) { Image(uiImage: image).resizable().scaledToFill() }
      else { PlaceArtwork(kind: kind, icon: emoji) }
    }
    .task(id: source.id) {
      image = nil
      let loaded = await PlacePhotos.shared.photo(for: source)
      if !Task.isCancelled { image = loaded }
    }
    .accessibilityHidden(true)
  }
}

struct DateStopPlaceholder: View {
  @Environment(\.palette) private var palette

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: ShelvrStyle.Radius.card, style: .continuous)
    HStack(spacing: ShelvrStyle.Space.row) {
      RoundedRectangle(cornerRadius: ShelvrStyle.Radius.tile, style: .continuous).fill(palette.well)
        .frame(width: ShelvrStyle.tileSide + ShelvrStyle.Space.inset, height: ShelvrStyle.tileSide + ShelvrStyle.Space.inset)
      VStack(alignment: .leading, spacing: ShelvrStyle.Space.related) {
        Capsule().fill(palette.well).frame(width: 140, height: 12)
        Capsule().fill(palette.well).frame(width: 90, height: 10)
      }
      Spacer(minLength: 0)
    }
    .padding(ShelvrStyle.Space.row)
    .background { shape.fill(palette.surface) }
    .overlay { shape.strokeBorder(palette.border) }
    .accessibilityHidden(true)
  }
}

struct DateEveningMap: View {
  let stops: [CLLocationCoordinate2D]
  let names: [String]

  var body: some View {
    Map(initialPosition: .automatic, interactionModes: []) {
      ForEach(Array(stops.enumerated()), id: \.offset) { index, point in
        Marker(names[index], monogram: Text("\(index + 1)"), coordinate: point)
      }
    }
    .frame(height: 160)
    .clipShape(.rect(cornerRadius: ShelvrStyle.Radius.card, style: .continuous))
    .accessibilityHidden(true)
  }
}

struct DateWhenSheet: View {
  @Binding var day: PlanDay
  @Binding var minutes: Int?
  let city: String
  let timeEdited: () -> Void
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: ShelvrStyle.Space.inset) {
          DatePicker(copy("datePlan.when"), selection: dayDate, in: PlanDay.today().date..., displayedComponents: .date)
            .datePickerStyle(.graphical)
            .environment(\.timeZone, .gmt)
            .tint(palette.primaryText)
          if minutes != nil {
            DatePicker(copy("datePlan.startTime"), selection: time, displayedComponents: .hourAndMinute)
              .font(.headline)
          } else {
            Button { minutes = 19 * 60; timeEdited() } label: {
              Label(copy("datePlan.addTime"), systemImage: "clock").font(.headline)
                .frame(maxWidth: .infinity, minHeight: ShelvrStyle.hitTarget)
            }
            .buttonStyle(.bordered).buttonBorderShape(.capsule).tint(palette.primaryText)
          }
          Text(copy("datePlan.timeNote", ["city": city])).font(.footnote).foregroundStyle(palette.muted)
        }
        .padding(ShelvrStyle.Space.screen)
      }
      .background(palette.background.ignoresSafeArea())
      .sheetTitle(copy("datePlan.when"))
      .toolbar { Button(copy("common.done")) { dismiss() } }
    }
    .paletteSheet()
  }

  private var dayDate: Binding<Date> {
    Binding { day.date } set: { day = PlanDay.today(timeZone: .gmt, now: $0) }
  }

  private var time: Binding<Date> {
    Binding {
      let value = minutes ?? 19 * 60
      return Calendar.current.date(bySettingHour: value / 60, minute: value % 60, second: 0, of: .now) ?? .now
    } set: {
      let parts = Calendar.current.dateComponents([.hour, .minute], from: $0)
      minutes = (parts.hour ?? 0) * 60 + (parts.minute ?? 0)
      timeEdited()
    }
  }
}

struct DateInviteSheet: View {
  let text: String
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: ShelvrStyle.Space.inset) {
          Text(text).font(.body).foregroundStyle(palette.foreground).textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(ShelvrStyle.Space.inset)
            .background(palette.surface, in: RoundedRectangle(cornerRadius: ShelvrStyle.Radius.card, style: .continuous))
          ShareLink(item: text) { Label(copy("datePlan.send"), systemImage: "square.and.arrow.up") }
            .buttonStyle(ShelvrPrimaryStyle())
            .simultaneousGesture(TapGesture().onEnded { Analytics.capture("date_plan_sent") })
        }
        .padding(ShelvrStyle.Space.screen)
      }
      .background(palette.background.ignoresSafeArea())
      .sheetTitle(copy("datePlan.inviteTitle"))
      .toolbar { Button(copy("common.done")) { dismiss() } }
    }
    .presentationDetents([.medium, .large])
    .paletteSheet()
  }
}

struct DateFirstSpotSheet: View {
  let city: String
  let listID: String?
  let pick: (DateStart) -> Void
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.dismiss) private var dismiss
  @State private var starts: [DateStart]?
  @State private var failed = false
  @State private var attempt = 0

  var body: some View {
    NavigationStack {
      Group {
        if failed {
          ContentUnavailableView {
            Label(copy("errors.tryAgain"), systemImage: "wifi.exclamationmark")
          } actions: { Button(copy("common.retry")) { attempt += 1 } }
        } else if let starts {
          if starts.isEmpty {
            ContentUnavailableView {
              Label { Text(copy("datePlan.tryAnotherFirst")) } icon: { Image(systemName: "mappin.slash").accessibilityHidden(true) }
            } description: { Text(copy("datePlan.firstUnavailable")) }
          } else {
            PaletteList { ForEach(starts, id: \.self) { spot in
              Button(spot.name) { pick(spot); dismiss() }
            } }
          }
        } else { ProgressView() }
      }
      .sheetTitle(copy("datePlan.pickFirst"))
      .toolbar { Button(copy("common.cancel")) { dismiss() } }
      .task(id: attempt) {
        failed = false
        do { for try await starts in backend.dateStarts(city: city, listID: listID) { self.starts = starts } }
        catch { if !Task.isCancelled { failed = true } }
      }
    }
    .paletteSheet()
  }
}

@MainActor enum CityClock {
  static func zone(of city: String, backend: Backend) async -> String? {
    var allowed = false
    do {
      for try await answer in backend.query("aiConsent:allowed", with: [:], as: Bool.self) {
        allowed = answer
        break
      }
    } catch { return nil }
    guard allowed, !Task.isCancelled else { return nil }
    let request = MKLocalSearch.Request()
    request.naturalLanguageQuery = city
    request.resultTypes = .address
    return try? await MKLocalSearch(request: request).start().mapItems.first?.timeZone?.identifier
  }
}
