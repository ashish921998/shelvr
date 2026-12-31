import ShelvrKit
import SwiftUI

struct GoOutView: View {
  let city: String
  let listID: String?
  let date: PlanDay?
  var first: DateStart?
  var include: TripInclude?
  let from: String
  let open: (AppLink) -> Void
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.locale) private var locale
  @Environment(\.palette) private var palette
  @State private var opened = false
  @State private var picking = false
  @State private var noSpot = false
  @State private var pickFailed = false
  @State private var pick: Task<Void, Never>?
  @State private var starts: [DateStart]?
  @State private var startHere = false

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: ShelvrStyle.Space.row) {
        VStack(alignment: .leading, spacing: ShelvrStyle.Space.tight) {
          Text(copy("goOut.title", ["city": city])).displayFont(.title).foregroundStyle(palette.foreground)
            .accessibilityAddTraits(.isHeader)
          if let date {
            Text(copy("goOut.forDay", ["day": date.formatted(.dateTime.weekday(.wide).month(.wide).day().locale(locale))]))
              .font(.subheadline).foregroundStyle(palette.muted)
          }
        }
        .padding(.bottom, ShelvrStyle.Space.related)
        if let chosen = anchor?.name ?? tripInclude?.name {
          Toggle(isOn: $startHere) {
            VStack(alignment: .leading, spacing: 2) {
              Text(copy("goOut.include", ["name": chosen])).font(.subheadline.weight(.semibold))
              Text(copy(anchor == nil ? "goOut.includeTripOnly" : tripInclude == nil ? "goOut.includeDateOnly" : "goOut.includeBoth"))
                .font(.footnote).foregroundStyle(palette.muted)
                .opacity(checking ? 0 : 1).accessibilityHidden(checking)
            }
          }
          .tint(palette.honey)
        }
        choice(.date, copy("homePlaces.planDate"), copy("goOut.dateDetail")) {
          let anchor = startHere ? anchor : nil
          Analytics.capture("city_plan_started", ["kind": "date", "when": date == nil ? "tonight" : "day", "from": from,
            "first_spot": anchor != nil])
          open(.plan(.evening(date), city: city, listID: listID, first: anchor))
        }
        choice(.trip, copy("homePlaces.planTrip"), copy("goOut.tripDetail")) {
          let chosen = startHere ? tripInclude : nil
          Analytics.capture("city_plan_started", ["kind": "trip", "when": "days", "from": from, "dated": date != nil,
            "first_spot": chosen != nil])
          open(.plan(.trip(date), city: city, listID: listID, include: chosen))
        }
        if listID == nil {
          choice(.pin, copy("goOut.quickPick"), copy("goOut.quickPickBody"), busy: picking) { pick = Task { await pickSpot() } }
          Button { open(.calendar(date, city: city)) } label: {
            Label(copy("goOut.viewCalendar"), systemImage: "calendar").font(.subheadline.bold())
              .frame(maxWidth: .infinity).frame(minHeight: ShelvrStyle.hitTarget)
          }
          .buttonStyle(.bordered).buttonBorderShape(.capsule).tint(palette.primaryText)
          .padding(.top, ShelvrStyle.Space.related)
        }
      }
      .padding(ShelvrStyle.Space.screen)
    }
    .background(palette.background.ignoresSafeArea())
    .alert(copy("plan.emptyTitle"), isPresented: $noSpot) { Button(copy("common.close")) {} } message: {
      Text(copy("goOut.noSpotBody", ["city": city]))
    }
    .alert(copy("errors.tryAgain"), isPresented: $pickFailed) { Button(copy("common.close")) {} }
    .onDisappear { pick?.cancel() }
    .task {
      if !opened { opened = true; Analytics.capture("go_out_opened", ["shared": listID != nil, "from": from]) }
    }
    .task(id: first) {
      guard first != nil else { return }
      do { for try await starts in backend.dateStarts(city: city, listID: listID) { self.starts = starts; break } }
      catch { if !Task.isCancelled { Analytics.failure("go_out_first_spot_failed") } }
    }
  }

  private var tripInclude: TripInclude? { listID == nil ? include : nil }
  private var anchor: DateStart? { first?.matching(in: starts) }
  private var checking: Bool { first != nil && starts == nil }

  private func choice(_ icon: ClayIcon, _ title: String, _ detail: String, busy: Bool = false, action: @escaping () -> Void) -> some View {
    let shape = RoundedRectangle(cornerRadius: ShelvrStyle.Radius.action, style: .continuous)
    return Button(action: action) {
      HStack(spacing: ShelvrStyle.Space.row) {
        ClayArtwork(icon: icon, side: ShelvrStyle.tileSide)
        VStack(alignment: .leading, spacing: 2) {
          Text(title).font(.headline).foregroundStyle(palette.foreground)
          Text(detail).font(.subheadline).foregroundStyle(palette.muted)
        }
        .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        if busy { ProgressView() } else {
          Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(palette.muted)
            .accessibilityHidden(true)
        }
      }
      .padding(ShelvrStyle.Space.inset)
      .background { shape.fill(palette.surface) }
      .overlay { shape.strokeBorder(palette.border) }
      .contentShape(shape)
    }
    .buttonStyle(HomeChromePressStyle())
    .disabled(busy)
    .accessibilityLabel(Text(title))
    .accessibilityHint(Text(detail))
  }

  private func pickSpot() async {
    guard !picking else { return }
    picking = true
    defer { picking = false }
    do {
      let loaded = try await backend.currentSavedMapPlaces(within: 2)
      guard !Task.isCancelled else { return }
      guard let loaded else { pickFailed = true; return }
      let key = PassportSection.cityKey(city)
      let spot = loaded.value.filter { $0.isSaved && PassportSection.cityKey($0.city) == key }.randomElement()
      guard let spot, case let .saved(itemID) = spot.source else {
        if loaded.cached { pickFailed = true } else { noSpot = true }
        return
      }
      Analytics.capture("go_out_spot_opened")
      open(.item(itemID, from: "go_out"))
    } catch {
      if !Task.isCancelled { pickFailed = true }
    }
  }
}
