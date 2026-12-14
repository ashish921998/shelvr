// PROTOTYPE, throwaway: three layouts for the spots reveal, switched by the Debug-only bar.
// Lives on prototype/ios-spots-reveal only. Fold the winner into SaveSpotRevealView, then drop this file.
import MapKit
import ShelvrKit
import SwiftUI

enum SpotsPrototype {
  static let variants = ["A", "B", "C", "D"]
  static let names = ["A": "Current list", "B": "Map first", "C": "What we found", "D": "One at a time"]
  static let key = "prototype.spotsVariant"
}

struct SpotsPrototypeModel {
  let city: String
  let pins: [EditablePlace]
  let shown: [EditablePlace]
  let busy: Bool
  let isRemoved: (EditablePlace) -> Bool
  let remove: (EditablePlace) -> Void
  let restore: (EditablePlace) -> Void
  let openCity: () -> Void
  let done: () -> Void
  let fix: () -> Void
}

struct SpotsPlaceIcon: View {
  let pin: EditablePlace
  var side: CGFloat = 44

  @State private var image: UIImage?

  var body: some View {
    PlaceArtwork(kind: MapPlace.kind(category: pin.category), icon: MapPlace.icon(name: pin.name, category: pin.category))
      .overlay { if let image { Image(uiImage: image).resizable().scaledToFill() } }
      .frame(width: side, height: side)
      .clipShape(.rect(cornerRadius: side * 0.3, style: .continuous))
      .task(id: pin.appleId ?? pin.name) {
        guard let place = MapPlace.spot(itemID: "prototype", pin) else { return }
        image = await PlacePhotos.shared.photo(for: .lookAround(place))
      }
  }
}

struct SpotsMapPin: View {
  let pin: EditablePlace
  var side: CGFloat = 52
  @State private var image: UIImage?
  private static let ink = Color(red: 45 / 255, green: 35 / 255, blue: 23 / 255)
  private static let paper = Color(red: 1, green: 249 / 255, blue: 234 / 255)

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
    VStack(spacing: 4) {
      ZStack(alignment: .bottomLeading) {
        Group {
          if let image {
            Image(uiImage: image).resizable().scaledToFill()
          } else {
            Text(MapPlace.icon(name: pin.name, category: pin.category)).font(.system(size: side * 0.45))
              .frame(maxWidth: .infinity, maxHeight: .infinity).background(Self.paper)
          }
        }
        .frame(width: side, height: side)
        .clipShape(shape)
        .overlay { shape.strokeBorder(Self.paper, lineWidth: 2.5) }
        .shadow(color: Self.ink.opacity(0.18), radius: 3, y: 2)
        Circle().fill(Color(uiColor: MapPinPalette.color(for: MapPlace.kind(category: pin.category))))
          .frame(width: 12, height: 12)
          .overlay { Circle().strokeBorder(Self.paper, lineWidth: 1.5) }
          .offset(x: -3, y: 1)
      }
      Text(pin.name).font(.system(size: 11, weight: .bold)).foregroundStyle(Self.ink)
        .lineLimit(2).multilineTextAlignment(.center).frame(width: 84)
        .shadow(color: Self.paper, radius: 1.5)
    }
    .task(id: pin.appleId ?? pin.name) {
      guard let place = MapPlace.spot(itemID: "prototype", pin) else { return }
      image = await PlacePhotos.shared.photo(for: .lookAround(place))
    }
  }
}

struct SpotsRemoveButton: View {
  let name: String
  let action: () -> Void
  @Environment(\.palette) private var palette

  var body: some View {
    Button(action: action) {
      Image(systemName: "minus").font(.footnote.weight(.bold)).foregroundStyle(palette.muted)
        .frame(width: 30, height: 30).background(palette.well, in: Circle())
        .frame(width: ShelvrStyle.hitTarget, height: ShelvrStyle.hitTarget)
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityLabel("Remove \(name)")
  }
}

struct SpotsListRow: View {
  let pin: EditablePlace
  let city: String
  let busy: Bool
  let remove: () -> Void
  @Environment(\.palette) private var palette

  var body: some View {
    HStack(spacing: ShelvrStyle.Space.row) {
      SpotsPlaceIcon(pin: pin)
      VStack(alignment: .leading, spacing: 2) {
        Text(pin.name).font(.headline)
        Text(pin.category.map { "\($0) · \(pin.city ?? city)" } ?? (pin.city ?? city)).font(.caption).foregroundStyle(palette.muted)
      }
      Spacer()
      SpotsRemoveButton(name: pin.name, action: remove).disabled(busy)
    }
  }
}

struct SpotsMapFirst: View {
  let model: SpotsPrototypeModel
  @Environment(\.palette) private var palette

  var body: some View {
    ZStack(alignment: .bottom) {
      Map {
        ForEach(Array(model.shown.enumerated()), id: \.offset) { _, pin in
          if let lat = pin.lat, let lng = pin.lng {
            Annotation("", coordinate: .init(latitude: lat, longitude: lng)) { SpotsMapPin(pin: pin) }
          }
        }
      }
      .ignoresSafeArea(edges: .top)
      VStack(alignment: .leading, spacing: ShelvrStyle.Space.row) {
        Text("\(model.shown.count) spots added to \(model.city)").font(.title3.bold())
          .padding(.horizontal, ShelvrStyle.Space.screen)
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: ShelvrStyle.Space.related) {
            ForEach(Array(model.shown.enumerated()), id: \.offset) { _, pin in
              VStack(alignment: .leading, spacing: ShelvrStyle.Space.tight) {
                HStack(alignment: .top) {
                  SpotsPlaceIcon(pin: pin, side: 36)
                  Spacer()
                  SpotsRemoveButton(name: pin.name) { model.remove(pin) }.disabled(model.busy).padding(-7)
                }
                Text(pin.name).font(.headline).lineLimit(2)
                Text(pin.city ?? model.city).font(.caption).foregroundStyle(palette.muted)
              }
              .padding(ShelvrStyle.Space.row)
              .frame(width: 170, height: 120, alignment: .topLeading)
              .background(palette.surface, in: .rect(cornerRadius: ShelvrStyle.Radius.card, style: .continuous))
            }
          }.padding(.horizontal, ShelvrStyle.Space.screen)
        }
        if model.shown.isEmpty {
          Button("Done", action: model.done).buttonStyle(ShelvrPrimaryStyle()).padding(.horizontal, ShelvrStyle.Space.screen)
        } else {
          Button("Open \(model.city)", action: model.openCity).buttonStyle(ShelvrPrimaryStyle())
            .disabled(model.busy).padding(.horizontal, ShelvrStyle.Space.screen)
        }
        HStack {
          Button("Done", action: model.done)
          Spacer()
          Button("Wrong or missing a place?", action: model.fix)
        }
        .font(.footnote).foregroundStyle(palette.muted).disabled(model.busy)
        .padding(.horizontal, ShelvrStyle.Space.screen)
      }
      .padding(.vertical, ShelvrStyle.Space.inset)
      .background(.regularMaterial, in: .rect(topLeadingRadius: ShelvrStyle.Radius.story, topTrailingRadius: ShelvrStyle.Radius.story))
    }
  }
}

struct SpotsChecklist: View {
  let model: SpotsPrototypeModel
  @Environment(\.palette) private var palette

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: ShelvrStyle.Space.row) {
        Text("What we found").firstRunTitle()
        Text("\(model.shown.count) of \(model.pins.count) spots in \(model.city). Tap one that's wrong.")
          .foregroundStyle(palette.muted)
        ForEach(Array(model.pins.enumerated()), id: \.offset) { _, pin in
          let removed = model.isRemoved(pin)
          Button { removed ? model.restore(pin) : model.remove(pin) } label: {
            HStack(spacing: ShelvrStyle.Space.row) {
              SpotsPlaceIcon(pin: pin).saturation(removed ? 0 : 1)
              VStack(alignment: .leading) {
                Text(pin.name).font(.headline).strikethrough(removed)
                Text(removed ? "Removed · tap to keep" : (pin.city ?? model.city)).font(.caption).foregroundStyle(palette.muted)
              }
              Spacer()
              Image(systemName: removed ? "circle" : "checkmark.circle.fill")
                .font(.title2).foregroundStyle(removed ? palette.muted : ShelvrStyle.accent)
            }
            .padding(ShelvrStyle.Space.row)
            .background(palette.surface, in: .rect(cornerRadius: ShelvrStyle.Radius.option, style: .continuous))
            .opacity(removed ? 0.55 : 1)
          }
          .buttonStyle(.plain).disabled(model.busy)
        }
        Button(action: model.fix) {
          HStack {
            Image(systemName: "plus.circle")
            Text("Anything missing?")
            Spacer()
            Image(systemName: "chevron.right")
          }
          .padding(ShelvrStyle.Space.inset)
          .overlay(RoundedRectangle(cornerRadius: ShelvrStyle.Radius.option).strokeBorder(palette.border, style: StrokeStyle(lineWidth: 1, dash: [5])))
        }
        .buttonStyle(.plain).foregroundStyle(palette.muted).disabled(model.busy)
      }
      .padding(ShelvrStyle.Space.screen)
    }
    .safeAreaInset(edge: .bottom) {
      VStack(spacing: ShelvrStyle.Space.related) {
        Button(model.shown.isEmpty ? "Done" : "Looks right", action: model.shown.isEmpty ? model.done : model.openCity)
          .buttonStyle(ShelvrPrimaryStyle())
        if !model.shown.isEmpty { Button("Not now", action: model.done).font(.footnote).foregroundStyle(palette.muted) }
      }
      .disabled(model.busy).padding(ShelvrStyle.Space.screen).background(palette.background)
    }
  }
}

struct SpotsOneAtATime: View {
  let model: SpotsPrototypeModel
  @State private var index = 0
  @Environment(\.palette) private var palette

  var body: some View {
    VStack(spacing: ShelvrStyle.Space.focus) {
      if index < model.pins.count {
        let pin = model.pins[index]
        Text("Spot \(index + 1) of \(model.pins.count)").font(.subheadline.bold()).foregroundStyle(palette.muted)
        VStack(alignment: .leading, spacing: 0) {
          if let lat = pin.lat, let lng = pin.lng {
            Map(initialPosition: .region(.init(center: .init(latitude: lat, longitude: lng), latitudinalMeters: 900, longitudinalMeters: 900)), interactionModes: []) {
              Annotation("", coordinate: .init(latitude: lat, longitude: lng)) { SpotsMapPin(pin: pin, side: 64) }
            }
            .frame(height: 260).id(index)
          }
          HStack(spacing: ShelvrStyle.Space.row) {
            SpotsPlaceIcon(pin: pin, side: 52)
            VStack(alignment: .leading, spacing: ShelvrStyle.Space.tight) {
            Text(pin.name).font(.title2.bold())
            Text("Found in this save · \(pin.city ?? model.city)").foregroundStyle(palette.muted)
            }
          }.frame(maxWidth: .infinity, alignment: .leading).padding(ShelvrStyle.Space.screen)
        }
        .background(palette.surface)
        .clipShape(.rect(cornerRadius: ShelvrStyle.Radius.story, style: .continuous))
        HStack(spacing: ShelvrStyle.Space.row) {
          Button { model.remove(pin); index += 1 } label: { Label("Not this", systemImage: "xmark").frame(maxWidth: .infinity) }
            .buttonStyle(ShelvrHoneyStyle())
          Button { index += 1 } label: { Label("Keep", systemImage: "checkmark").frame(maxWidth: .infinity) }
            .buttonStyle(ShelvrPrimaryStyle(compact: true))
        }.disabled(model.busy)
        Button("Skip the rest") { index = model.pins.count }.font(.footnote).foregroundStyle(palette.muted)
      } else {
        Spacer()
        Text(model.shown.isEmpty ? "No places left in this save" : "\(model.shown.count) spots kept in \(model.city)")
          .font(.title.bold()).multilineTextAlignment(.center)
        if !model.shown.isEmpty {
          Button("Open \(model.city)", action: model.openCity).buttonStyle(ShelvrPrimaryStyle())
        }
        Button("Done", action: model.done)
        Button("Wrong or missing a place?", action: model.fix).font(.footnote).foregroundStyle(palette.muted)
        Spacer()
      }
    }
    .disabled(model.busy)
    .padding(ShelvrStyle.Space.screen)
  }
}

struct SpotsPrototypeSwitcher: View {
  @AppStorage(SpotsPrototype.key) private var variant = "A"

  var body: some View {
    #if DEBUG
      HStack(spacing: 14) {
        Button { step(-1) } label: { Image(systemName: "chevron.left") }
        Text("\(variant) · \(SpotsPrototype.names[variant] ?? "")").font(.footnote.monospaced().bold())
        Button { step(1) } label: { Image(systemName: "chevron.right") }
      }
      .foregroundStyle(.white)
      .padding(.horizontal, 16).padding(.vertical, 10)
      .background(.black.opacity(0.85), in: Capsule())
      .shadow(radius: 6)
      .accessibilityIdentifier("prototype_switcher")
    #endif
  }

  private func step(_ by: Int) {
    let all = SpotsPrototype.variants
    let at = all.firstIndex(of: variant) ?? 0
    variant = all[(at + by + all.count) % all.count]
  }
}
