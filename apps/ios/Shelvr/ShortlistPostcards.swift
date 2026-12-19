import ShelvrKit
import SwiftUI

struct ShortlistPhoto: View {
  let pin: CityPlace
  let saves: [LibrarySave]
  @Environment(\.palette) private var palette

  @ScaledMetric(relativeTo: .largeTitle) private var glyphSide: CGFloat = 34

  var body: some View {
    let place = pin.mapPlace
    palette.frame.overlay {
      PlacePhoto(source: pin.cityPhoto(save: saves.first { $0.id == pin.itemID })) {
        GeometryReader { proxy in
          let side = min(proxy.size.width, proxy.size.height)
          ZStack {
            LinearGradient(colors: [palette.honey.opacity(0.26), palette.frame], startPoint: .topLeading, endPoint: .bottomTrailing)
            if let emoji = place.emoji {
              Text(emoji).font(.largeTitle).fixedSize().scaleEffect(side * 0.48 / glyphSide)
                .frame(width: side, height: side)
            } else {
              ClayArtwork(icon: .pin, side: side * 0.62)
            }
          }
        }
      }
    }
    .clipped()
    .accessibilityHidden(true)
  }
}

struct ShortlistPostcards: View {
  let picks: [CityPlace]
  let saves: [LibrarySave]
  @Environment(\.palette) private var palette

  var body: some View {
    GeometryReader { proxy in
      let width = min(122, proxy.size.width * 0.4)
      let step = min(width * 0.84, max(0, proxy.size.width - width - 16) / CGFloat(max(1, picks.count - 1)))
      ZStack {
        ForEach(Array(picks.enumerated()), id: \.element.id) { index, pin in
          let position = CGFloat(index) - CGFloat(picks.count - 1) / 2
          ShortlistPhoto(pin: pin, saves: saves)
            .padding(ShelvrStyle.Space.tight)
            .padding(.bottom, ShelvrStyle.Space.related)
            .background(palette.onPhoto, in: .rect(cornerRadius: ShelvrStyle.Space.related))
            .frame(width: width, height: width + 8)
            .shadow(color: palette.shadow.opacity(0.24), radius: 4, y: 3)
            .rotationEffect(.degrees(Double(position) * (picks.count > 3 ? 5 : 9)))
            .offset(x: step * position, y: abs(position) * 5)
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
    .frame(height: 164)
    .accessibilityHidden(true)
  }
}

struct SoloPickView: View {
  let city: String
  let saves: [LibrarySave]
  let shortlist: CityShortlist
  @State var place: CityPlace
  let viewSave: (CityPlace) -> Void
  @Environment(\.palette) private var palette
  @Environment(\.copy) private var copy
  @Environment(\.dismiss) private var dismiss
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    ScrollView {
      VStack(spacing: ShelvrStyle.Space.focus) {
        Text(copy("plan.todayPick")).displayFont(.title).accessibilityAddTraits(.isHeader)
        VStack(spacing: ShelvrStyle.Space.inset) {
          ShortlistPhoto(pin: place, saves: saves)
            .aspectRatio(1.1, contentMode: .fit)
            .clipShape(.rect(cornerRadius: ShelvrStyle.Radius.tile))
            .padding(ShelvrStyle.Space.related)
            .background(palette.onPhoto, in: .rect(cornerRadius: ShelvrStyle.Radius.card))
            .frame(maxWidth: 420)
          VStack(spacing: ShelvrStyle.Space.tight) {
            Text(place.name).displayFont(.title).accessibilityAddTraits(.isHeader)
            if let category = copy.placeCategory(place.category) {
              Text(category).font(.body).foregroundStyle(palette.muted)
            }
          }
        }
        .id(place)
        .transition(reduceMotion ? .identity : .scale(scale: 0.93).combined(with: .opacity))
        if typeSize.isAccessibilitySize { actions }
      }
      .multilineTextAlignment(.center)
      .padding(ShelvrStyle.Space.screen)
      .frame(maxWidth: .infinity)
    }
    .safeAreaInset(edge: .bottom) {
      if !typeSize.isAccessibilitySize {
        actions.padding(.horizontal, ShelvrStyle.Space.screen).background(palette.background)
      }
    }
    .background(palette.background)
    .foregroundStyle(palette.foreground)
    .navigationTitle(city)
    .navigationBarTitleDisplayMode(.inline)
    .onChange(of: shortlist.index.pins) {
      guard let current = shortlist.index.refreshedPin(for: place) else { dismiss(); return }
      place = current
    }
  }

  private var actions: some View {
    VStack(spacing: ShelvrStyle.Space.related) {
      Button(copy("capture.viewSave")) { viewSave(place) }
        .buttonStyle(ShelvrPrimaryStyle(compact: true))
      if shortlist.picks.count > 1 {
        Button {
          if let next = shortlist.pick(excluding: place) {
            withAnimation(reduceMotion ? nil : .snappy(duration: 0.32)) { place = next }
          }
        } label: {
          Label(copy("plan.pickAgain"), systemImage: "dice.fill")
            .font(.headline).foregroundStyle(palette.primaryText)
            .frame(maxWidth: .infinity, minHeight: ShelvrStyle.hitTarget)
            .contentShape(Rectangle())
        }
        .buttonStyle(HomeChromePressStyle())
      }
    }
  }
}
