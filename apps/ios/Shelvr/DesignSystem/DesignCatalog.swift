#if DEBUG
import ShelvrKit
import SwiftUI

struct DesignCatalog: View {
  private enum Page: String, CaseIterable {
    case style = "Style", controls = "Controls", places = "Places", plans = "Plans"
  }

  @Environment(\.colorScheme) private var systemScheme
  @Environment(\.dynamicTypeSize) private var systemSize
  @State private var page: Page = .style
  @State private var scheme: ColorScheme?
  @State private var size: DynamicTypeSize?
  @State private var trip = true
  @State private var walk = false
  @State private var destination = "lisbon"
  @State private var sheet = false

  var body: some View {
    let appearance = scheme ?? systemScheme
    let palette = HomeChromePalette(appearance)
    VStack(spacing: 0) {
      HStack {
        BrandLockup(palette: palette)
        Spacer()
        Menu {
          Button("System size") { size = nil }
          Button("Default") { size = .large }
          Button("Extra large") { size = .xxxLarge }
          Button("Accessibility") { size = .accessibility2 }
        } label: { Image(systemName: "textformat.size").frame(width: ShelvrStyle.hitTarget, height: ShelvrStyle.hitTarget) }
          .accessibilityLabel("Text size")
        Button {
          scheme = appearance == .light ? .dark : .light
        } label: {
          Image(systemName: appearance == .light ? "moon.fill" : "sun.max.fill").frame(width: ShelvrStyle.hitTarget, height: ShelvrStyle.hitTarget)
        }.accessibilityLabel(appearance == .light ? "Use dark mode" : "Use light mode")
      }
      .dynamicTypeSize(...DynamicTypeSize.xLarge)
      Picker("Section", selection: $page) {
        ForEach(Page.allCases, id: \.self) { Text($0.rawValue).tag($0) }
      }.pickerStyle(.segmented).padding(.bottom, 8)
      ScrollView {
        VStack(alignment: .leading, spacing: ShelvrStyle.Space.focus) {
          switch page {
          case .style: CatalogStyle()
          case .controls: CatalogControls(trip: $trip, walk: $walk, sheet: $sheet)
          case .places: CatalogPlaces(destination: $destination)
          case .plans:
            Picker("Plan", selection: $trip) {
              Text("Date nights").tag(false)
              Text("Trips").tag(true)
            }.pickerStyle(.segmented)
            FirstPlanCard(plan: example).id(trip)
            Text("The city and plan type follow your choices in Places and Controls.").font(.footnote).foregroundStyle(palette.muted)
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 16)
        .dynamicTypeSize(size ?? systemSize)
      }
      .scrollIndicators(.hidden)
      .id(page)
    }
    .padding(.horizontal, ShelvrStyle.Space.screen)
    .frame(maxWidth: 620)
    .frame(maxWidth: .infinity)
    .background(palette.background.ignoresSafeArea())
    .foregroundStyle(palette.foreground)
    .tint(palette.primaryText)
    .fontDesign(.rounded)
    .sheet(isPresented: $sheet) {
      ScrollView { FirstPlanCard(plan: example).padding(ShelvrStyle.Space.focus) }
        .safeAreaInset(edge: .bottom) {
          Button("Done") { sheet = false }.buttonStyle(ShelvrPrimaryStyle())
            .padding(.horizontal, ShelvrStyle.Space.focus).padding(.vertical, ShelvrStyle.Space.related)
            .background(palette.background)
        }
        .fontDesign(.rounded)
        .dynamicTypeSize(size ?? systemSize)
        .background(palette.background)
        .preferredColorScheme(scheme)
    }
    .environment(\.palette, palette)
    .preferredColorScheme(scheme)
  }

  private var example: FirstPlan {
    var draft = OnboardingProgress()
    draft.choose(goal: trip ? "travel" : "date")
    draft.city = destination
    draft.style = walk ? .walk : .dinner
    draft.spend = .extra
    draft.focus = walk ? .outdoors : .sights
    draft.party = .family
    draft.duration = 3
    return FirstPlan(draft)
  }
}

private struct CatalogStyle: View {
  @Environment(\.palette) private var palette
  @Environment(\.self) private var environment

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("Travel scrapbook").displayFont(.largeTitle)
      Text("Shelvr’s iOS design system").foregroundStyle(palette.muted)
      HStack(spacing: ShelvrStyle.Space.tight) {
        ForEach(["lisbon", "austin", "tokyo"], id: \.self) { id in
          if let city = StampCity.catalog.first(where: { $0.id == id }) {
            CityStampView(city: city, size: 90, tilt: .degrees(id == "austin" ? 6 : -8), palette: palette) {
              Image(systemName: id == "lisbon" ? "tram.fill" : id == "austin" ? "guitars.fill" : "train.side.front.car")
                .font(.title3)
            }
          }
        }
      }
      .frame(maxWidth: .infinity).padding(.vertical, 12)
      .background { ContourPaper(seed: 12, palette: palette).clipped() }
    }
    VStack(alignment: .leading, spacing: 12) {
      Text("Color").displayFont(.title3)
      ForEach(swatches, id: \.0) { name, color in
        HStack(spacing: 12) {
          RoundedRectangle(cornerRadius: 9).fill(color).frame(width: 36, height: 28)
            .overlay { RoundedRectangle(cornerRadius: 9).strokeBorder(palette.border) }
          Text(name).font(.subheadline.weight(.medium))
          Spacer(minLength: 4)
          Text(hex(color)).font(.footnote.monospaced()).foregroundStyle(palette.muted)
        }.accessibilityElement(children: .combine)
      }
    }
    Divider()
    VStack(alignment: .leading, spacing: 12) {
      Text("Type").displayFont(.title3)
      Text("Lisbon").displayFont(.largeTitle)
      Text("Bricolage Grotesque · Display").font(.caption).foregroundStyle(palette.muted)
      Text("A walk through Alfama").firstRunTitle()
      Text("SF Rounded · Large title").font(.caption).foregroundStyle(palette.muted)
      Text("Your first stop").font(.headline)
      Text("Start by the river and follow the tram up the hill.").font(.body)
      MetaLine(parts: [.init(icon: .pin, text: "Lisbon"), .init(text: "3 places")])
    }
    VStack(alignment: .leading, spacing: 12) {
      Text("Spacing").displayFont(.title3)
      ForEach(spaces, id: \.0) { name, value in
        HStack {
          Capsule().fill(palette.primaryText).frame(width: value, height: 6).frame(width: 28, alignment: .leading)
          Text(name)
          Spacer()
          Text("\(Int(value)) pt").monospacedDigit().foregroundStyle(palette.muted)
        }.font(.subheadline)
      }
    }
  }

  private var spaces: [(String, CGFloat)] {
    [("Tight", ShelvrStyle.Space.tight), ("Related", ShelvrStyle.Space.related), ("Row", ShelvrStyle.Space.row),
      ("Inset", ShelvrStyle.Space.inset), ("Screen", ShelvrStyle.Space.screen), ("Focus", ShelvrStyle.Space.focus)]
  }

  private var swatches: [(String, Color)] {
    [("Paper", palette.background), ("Surface", palette.surface), ("Text", palette.foreground),
      ("Secondary text", palette.muted), ("Action", palette.action), ("On action", palette.onAction),
      ("Honey", ShelvrStyle.accent), ("Card", palette.frame), ("Accent text", palette.primaryText), ("Border", palette.border),
      ("Secondary outline", palette.secondaryBorder)]
  }

  private func hex(_ color: Color) -> String {
    let rgb = color.resolve(in: environment)
    return "#" + [rgb.red, rgb.green, rgb.blue].map { String(format: "%02X", Int((min(max($0, 0), 1) * 255).rounded())) }.joined()
  }
}

private struct CatalogControls: View {
  @Environment(\.copy) private var copy
  @Binding var trip: Bool
  @Binding var walk: Bool
  @Binding var sheet: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("Choices").displayFont(.title)
      ForEach(["date", "travel"], id: \.self) { goal in
        let key = "onboardingQ.goal" + goal.capitalized
        ShelvrChoice(title: copy(key), detail: copy(key + "Body"), emoji: goal == "travel" ? "✈️" : "🍷",
          prominent: true, selected: trip == (goal == "travel")) { trip = goal == "travel" }
      }
      ShelvrChoice(title: "Start with a walk", emoji: "🌳", selected: walk) { walk.toggle() }
    }
    VStack(alignment: .leading, spacing: 12) {
      Text("Actions").displayFont(.title3)
      Button("Preview plan") { sheet = true }.buttonStyle(ShelvrPrimaryStyle())
      Button("Continue") {}.buttonStyle(ShelvrPrimaryStyle()).disabled(true)
      Button("Plan a trip", systemImage: "suitcase.fill") {}.buttonStyle(ShelvrHoneyStyle())
      Button("View calendar", systemImage: "calendar") {}.buttonStyle(ShelvrSecondaryStyle(fills: true))
      HStack(spacing: ShelvrStyle.Space.related) {
        Button("Invite", systemImage: "person.badge.plus") {}
        Button("Delete", systemImage: "trash", role: .destructive) {}
      }
      .buttonStyle(ShelvrSecondaryStyle())
    }
    VStack(alignment: .leading, spacing: 12) {
      Text("Loading").displayFont(.title3)
      SkeletonSaveRows(count: 1, style: .card(radius: 28))
    }
  }
}

private struct CatalogPlaces: View {
  @Environment(\.palette) private var palette
  @Environment(\.copy) private var copy
  @Environment(\.dynamicTypeSize) private var size
  @Binding var destination: String

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("City photos").displayFont(.title)
      LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: size.isAccessibilitySize ? 1 : 2), spacing: 12) {
        ForEach(["lisbon", "miami", "bali", "tokyo"], id: \.self) { id in
          if let reel = SampleReel.all.first(where: { $0.id == id }) {
            CityPhotoChoice(title: copy(reel.cityKey), picture: reel.poster, selected: destination == id) { destination = id }
          }
        }
      }
    }
    VStack(alignment: .leading, spacing: 12) {
      Text("Place tiles").displayFont(.title3)
      TileRow(title: "Wynwood Walls", subtitle: "Landmark photo", palette: palette) {
        PlaceArtwork(kind: .activities, icon: "📸", picture: "stop-wynwood-walls")
      } trailing: { EmptyView() }
      TileRow(title: "Coyo Taco", subtitle: "Food category", palette: palette) {
        PlaceArtwork(kind: .food, icon: "🌮")
      } trailing: { EmptyView() }
      TileRow(title: "Map", subtitle: "No photo or category", palette: palette) {
        HomeMapBadge(palette: palette, side: ShelvrStyle.tileSide)
      } trailing: { EmptyView() }
    }
    VStack(alignment: .leading, spacing: 12) {
      Text("Clay icons").displayFont(.title3)
      LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: size.isAccessibilitySize ? 2 : 4), spacing: 12) {
        ForEach(ClayIcon.allCases, id: \.self) { icon in
          VStack(spacing: 4) {
            ClayArtwork(icon: icon, side: ShelvrStyle.tileSide)
            Text(icon.rawValue.replacingOccurrences(of: "Clay", with: "")).font(.caption).foregroundStyle(palette.muted)
          }
        }
      }
    }
    VStack(alignment: .leading, spacing: 12) {
      Text("Trip days").displayFont(.title3)
      HStack(spacing: 16) {
        ForEach(1...5, id: \.self) { day in
          PlanStopBadge(number: day, color: palette.tripDay(day), onColor: palette.onTripDay)
        }
      }
    }
  }
}

#Preview { DesignCatalog() }
#endif
