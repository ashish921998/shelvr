import ShelvrKit
import SwiftUI

struct TripSummaryHeader: View {
  let trip: CityTrip
  let editStay: (() -> Void)?
  var listId: String?
  var sharedOnly = false
  var invite: (() -> Void)?
  var inviting = false
  var confirmingInvite: Binding<Bool> = .constant(false)
  var confirmInvite: () -> Void = {}
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 12) {
        if !typeSize.isAccessibilitySize {
          Color.secondary.opacity(0.12)
            .overlay {
              if let cover = trip.cover { TripCover(base64: cover, side: 52) }
              else { LibraryCityPhoto(city: LibraryCity(named: trip.city), height: 52, sceneryOnly: true) }
            }
            .frame(width: 52, height: 52)
            .clipShape(RoundedRectangle(cornerRadius: ShelvrStyle.Radius.tile, style: .continuous))
            .accessibilityHidden(true)
        }
        VStack(alignment: .leading, spacing: 2) {
          Text(trip.name ?? copy("tripPlanner.tripTitle", ["city": trip.city]))
            .font(.title3.bold()).foregroundStyle(palette.foreground).lineLimit(2)
          Text(summary).font(.subheadline.weight(.semibold)).foregroundStyle(palette.muted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        if !typeSize.isAccessibilitySize { trailing }
      }
      if typeSize.isAccessibilitySize { trailing }
      stayRow
    }
    .padding(.horizontal, 20)
  }

  @ViewBuilder private var trailing: some View {
    if let listId {
      TripPeopleSlot(listId: listId, canInvite: !sharedOnly) {
        if let invite { inviteButton(invite) }
      }
    } else if let invite {
      inviteButton(invite)
    }
  }

  private func inviteButton(_ action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Label(copy("tripShare.invite"), systemImage: "person.badge.plus")
        .font(.subheadline.weight(.semibold)).lineLimit(1)
        .padding(.horizontal, 14).frame(minHeight: 44)
        .foregroundStyle(palette.primaryText)
        .background(palette.frame, in: Capsule())
        .overlay { Capsule().strokeBorder(palette.border) }
        .contentShape(Capsule())
    }
    .buttonStyle(HomeChromePressStyle())
    .disabled(inviting)
    .accessibilityHint(copy("tripShare.inviteHint"))
    .confirmationDialog(copy("tripShare.confirmTitle"), isPresented: confirmingInvite, titleVisibility: .visible) {
      Button(copy("tripShare.confirmAction"), action: confirmInvite)
      Button(copy("common.cancel"), role: .cancel) {}
    } message: { Text(copy("tripShare.create")) }
  }

  @ViewBuilder private var stayRow: some View {
    if let stay = trip.stay {
      let row = Label(copy("tripPlanner.stayingAt", ["name": stay.name]), systemImage: "bed.double")
        .font(.subheadline.weight(.semibold))
        .foregroundStyle(palette.foreground)
        .lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
      if let editStay {
        Button(action: editStay) { row.contentShape(Rectangle()) }
          .buttonStyle(HomeChromePressStyle())
          .accessibilityHint(copy("tripPlanner.editStay"))
      } else {
        row
      }
    }
  }

  private var summary: String {
    let length = copy("trip.dayCount", count: trip.days.count)
    let places = copy("homePlaces.spotCount", count: trip.placeCount)
    guard let start = trip.startDay else { return length + " · " + places }
    let style = Date.FormatStyle.dateTime.month(.abbreviated).day().locale(Locale(identifier: copy.locale))
    let end = start.adding(max(0, trip.days.count - 1))
    let dates = copy("tripPlanner.dateRange", ["start": start.formatted(style), "end": end.formatted(style)])
    return dates + " · " + length + " · " + places
  }
}

struct TripPeopleSlot<Fallback: View>: View {
  let listId: String
  let canInvite: Bool
  @ViewBuilder let fallback: () -> Fallback
  @Environment(Backend.self) private var backend
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var status: Status = .loading

  private enum Status { case loading, people(TripPeople, SharedListDetail), plain }

  private var diameter: CGFloat { typeSize.isAccessibilitySize ? 40 : 32 }
  private var overlap: CGFloat { diameter * 0.3125 }

  var body: some View {
    Group {
      switch status {
      case .loading: if backend.isOffline { fallback() } else { placeholder }
      case .plain: fallback()
      case let .people(people, detail): stack(people, detail)
      }
    }
    .task(id: listId) {
      status = .loading
      do {
        for try await detail in backend.socialQuery("sharedLists:getSharedList", arguments: ["listId": listId], as: SharedListDetail?.self) {
          try Task.checkCancellation()
          if let detail, let people = TripPeople(members: detail.members) { status = .people(people, detail) } else { status = .plain }
        }
      } catch { if !Task.isCancelled { status = .plain } }
    }
  }

  private var placeholder: some View {
    HStack(spacing: -overlap) {
      ForEach(0..<3, id: \.self) { _ in circle(palette.well) {} }
    }
    .fixedSize()
    .accessibilityHidden(true)
  }

  private func stack(_ people: TripPeople, _ detail: SharedListDetail) -> some View {
    HStack(spacing: -overlap) {
      if let link = AppLink("/shared-list/" + listId) {
        NavigationLink(value: link) {
          HStack(spacing: -overlap) {
            ForEach(Array(people.faces.enumerated()), id: \.offset) { _, person in avatar(person) }
          }
          .accessibilityHidden(true)
        }
        .buttonStyle(HomeChromePressStyle())
        .accessibilityLabel(copy("sharedLists.people"))
        .accessibilityValue(names(detail))
        .padding(.vertical, 6).contentShape(Rectangle()).padding(.vertical, -6)
      }
      if canInvite { plus(detail) }
    }
    .fixedSize()
  }

  private func plus(_ detail: SharedListDetail) -> some View {
    ShareLink(item: detail.inviteURL(preview: backend.environment.variant == .development)) {
      circle(palette.surface) {
        Image(systemName: "plus").font(.subheadline.weight(.semibold)).foregroundStyle(palette.honey)
      }
      .overlay { Circle().inset(by: 2).strokeBorder(palette.border) }
    }
    .padding([.vertical, .trailing], 6).contentShape(Rectangle()).padding([.vertical, .trailing], -6)
    .accessibilityLabel(copy("tripShare.invite"))
    .accessibilityHint(copy("sharedLists.inviteHint"))
  }

  @ViewBuilder private func avatar(_ face: TripPeople.Face) -> some View {
    switch face {
    case .you:
      circle(palette.honey) { initial(String(copy("sharedLists.you").prefix(1)), palette.onHoney) }
    case let .initial(letter):
      circle(palette.ink) { initial(letter, palette.onInk) }
    case .someone:
      circle(palette.well) {
        Image(systemName: "person.fill").font(.subheadline).foregroundStyle(palette.muted)
      }
    }
  }

  private func initial(_ text: String, _ color: Color) -> some View {
    Text(text).font(.subheadline.weight(.bold)).foregroundStyle(color)
  }

  private func circle(_ fill: Color, @ViewBuilder content: () -> some View) -> some View {
    content()
      .dynamicTypeSize(...DynamicTypeSize.xxLarge)
      .frame(width: diameter, height: diameter)
      .background(fill, in: Circle())
      .overlay { Circle().strokeBorder(palette.background, lineWidth: 2) }
  }

  private func names(_ detail: SharedListDetail) -> String {
    ListFormatter.localizedString(byJoining: detail.members.map {
      $0.isYou ? copy("sharedLists.you") : $0.firstName ?? copy("sharedLists.someone")
    })
  }
}

struct TripDayCard: View {
  let trip: CityTrip
  let day: Int
  let open: () -> Void
  @Environment(\.copy) private var copy
  @Environment(\.locale) private var locale
  @Environment(\.palette) private var palette

  var body: some View {
    let stops = trip.stops(on: day)
    let shape = RoundedRectangle(cornerRadius: ShelvrStyle.Radius.option, style: .continuous)
    Button(action: open) {
      HStack(spacing: 12) {
        VStack(alignment: .leading, spacing: 3) {
          HStack(spacing: 6) {
            Circle().fill(palette.tripDay(day)).frame(width: 10, height: 10).accessibilityHidden(true)
            Text(title).font(.headline).foregroundStyle(palette.foreground)
          }
          Text(stops.isEmpty ? copy("tripSetup.emptyDay") : details(stops))
            .font(.subheadline).foregroundStyle(palette.muted)
          if let date = trip.date(ofDay: day) {
            Text(date.formatted(.dateTime.weekday(.wide).month(.abbreviated).day().locale(Locale(identifier: copy.locale))))
              .font(.caption.weight(.semibold)).foregroundStyle(palette.muted)
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        photos(stops)
      }
      .padding(12)
      .background(palette.surface, in: shape)
      .overlay { shape.strokeBorder(palette.border) }
      .contentShape(shape)
    }
    .buttonStyle(HomeChromePressStyle())
    .accessibilityElement(children: .combine)
    .accessibilityHint(day == 0 ? copy("tripPlanner.showUnplanned") : copy("tripPlanner.showDay", ["day": day.formatted()]))
  }

  private func details(_ stops: [CityTrip.Stop]) -> String {
    let spots = copy("homePlaces.spotCount", count: stops.count)
    let km = day > 0 ? trip.timeline(for: day).km : 0
    guard km >= 0.1 else { return spots }
    return TripTimeText.distance(km, locale: locale) + " · " + spots
  }

  private var title: String {
    day == 0 ? copy("tripPlanner.unplanned") : copy("trip.dayTab", ["day": day.formatted()])
  }

  private func photos(_ stops: [CityTrip.Stop]) -> some View {
    HStack(spacing: -10) {
      ForEach(Array(stops.prefix(3).enumerated()), id: \.element.id) { index, stop in
        PlacePhoto(source: .venue(stop.mapPlace(in: trip.city), size: TripCard.photo)) {
          palette.tripDay(day).opacity(0.22).overlay {
            Text((index + 1).formatted()).font(.caption.bold()).foregroundStyle(palette.foreground)
          }
        }
        .frame(width: TripCard.photo, height: TripCard.photo)
        .clipShape(RoundedRectangle(cornerRadius: ShelvrStyle.Radius.tile, style: .continuous))
        .overlay { RoundedRectangle(cornerRadius: ShelvrStyle.Radius.tile, style: .continuous).strokeBorder(palette.surface, lineWidth: 2) }
      }
    }
    .accessibilityHidden(true)
  }
}

struct TripSourceTag: View {
  let source: String?
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette

  var body: some View {
    if let key {
      Text(copy(key)).font(.caption2.weight(.bold))
        .foregroundStyle(source == "suggested" ? palette.muted : palette.primaryText)
        .padding(.horizontal, 6).padding(.vertical, 2)
        .background(source == "suggested" ? palette.frame : ShelvrStyle.accent.opacity(0.18), in: Capsule())
    }
  }

  private var key: String? {
    switch source {
    case "save": "tripPlanner.badgeYours"
    case "suggested": "tripPlanner.badgeSuggested"
    case "list": "tripPlanner.badgeOnList"
    case "added": "tripPlanner.badgeAdded"
    default: nil
    }
  }
}

struct TripEmptyDayAdd: View {
  let title: String
  let action: String
  @Environment(\.palette) private var palette

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: ShelvrStyle.Radius.option, style: .continuous)
    VStack(spacing: 4) {
      Text(title).font(.subheadline).foregroundStyle(palette.muted)
      Label(action, systemImage: "plus").font(.subheadline.weight(.semibold)).foregroundStyle(palette.primaryText)
    }
    .frame(maxWidth: .infinity, minHeight: 76)
    .overlay { shape.strokeBorder(palette.border, style: StrokeStyle(lineWidth: 1.5, dash: [6, 5])) }
    .contentShape(shape)
    .padding(.horizontal, 20).padding(.vertical, 8)
  }
}
