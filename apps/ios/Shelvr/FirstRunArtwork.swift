import ShelvrKit
import SwiftUI

struct FirstRunPicture: View {
  let name: String
  let ext: String

  var body: some View {
    if let url = Bundle.main.url(forResource: name, withExtension: ext),
      let image = UIImage(contentsOfFile: url.path) {
      Image(uiImage: image).resizable()
    }
  }
}

struct BrandLockup: View {
  let palette: HomeChromePalette
  @ScaledMetric(relativeTo: .largeTitle) private var icon: CGFloat = 34

  var body: some View {
    HStack(spacing: 9) {
      FirstRunPicture(name: "first-run-icon", ext: "png").frame(width: icon, height: icon)
        .clipShape(.rect(cornerRadius: icon * 0.22, style: .continuous))
      Text("shelvr").wordmarkFont(38)
    }.foregroundStyle(palette.foreground).accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
  }
}

struct LisbonSignInHero: View {
  let palette: HomeChromePalette
  @Environment(\.copy) private var copy
  @Environment(\.accessibilityReduceMotion) private var reduced
  @Environment(\.colorScheme) private var scheme
  @State private var drawn = false

  var body: some View {
    GeometryReader { bounds in
      VStack(alignment: .leading, spacing: 5) {
        Capsule().fill(bezel).frame(width: 64, height: 18)
          .frame(maxWidth: .infinity).padding(.bottom, 6)
        Text(copy("onboarding.sceneLisbon")).font(.system(size: 22, weight: .bold))
        Text(copy("onboarding.sceneSpaceMeta")).font(.caption2).foregroundStyle(palette.muted)
        route.frame(height: 120)
        HStack(spacing: 6) {
          ForEach(["library-city-lisbon", "city-lisbon-food", "library-city-prague"], id: \.self) { photo in
            FirstRunPicture(name: photo, ext: "jpg").scaledToFill().frame(width: 32, height: 40)
              .clipShape(.rect(cornerRadius: 6))
          }
          Text(copy("signInScene.fromReels")).font(.caption2).foregroundStyle(palette.muted)
        }
        .padding(.vertical, 4)
        Text(copy("signInScene.dateTitle")).font(.system(size: 15, weight: .bold))
        ForEach(Array(zip(["signInScene.sunset", "signInScene.dinner", "signInScene.dessert"],
          ["onboarding.sceneMiradouro", "onboarding.sceneTimeOut", "onboarding.scenePasteis"])), id: \.0) { slot, stop in
          HStack {
            Text(copy(slot)).font(.system(size: 11, weight: .bold))
            Text(copy(stop)).font(.system(size: 12, weight: .regular))
          }
        }
      }
      .padding(.horizontal, 23).padding(.top, 17)
      .frame(width: min(236, bounds.size.width * 0.82), height: bounds.size.height + 40, alignment: .top)
      .background(palette.background, in: .rect(cornerRadius: 46))
      .overlay { RoundedRectangle(cornerRadius: 46).strokeBorder(bezel, lineWidth: 9) }
      .overlay { RoundedRectangle(cornerRadius: 46).strokeBorder(palette.border, lineWidth: scheme == .dark ? 1 : 0) }
      .frame(maxWidth: .infinity)
    }
    .clipped()
    .mask(LinearGradient(stops: [.init(color: .black, location: 0), .init(color: .black, location: 0.79),
      .init(color: .clear, location: 1)], startPoint: .top, endPoint: .bottom))
    .accessibilityHidden(true)
    .onAppear { withAnimation(reduced ? nil : .easeInOut(duration: 1.4)) { drawn = true } }
  }

  private var bezel: Color { scheme == .dark ? Color(white: 0.055) : palette.foreground }

  private var route: some View {
    GeometryReader { proxy in
      let w = proxy.size.width, h = proxy.size.height
      let pins = [CGPoint(x: 0.24*w, y: 0.32*h), CGPoint(x: 0.62*w, y: 0.22*h), CGPoint(x: 0.70*w, y: 0.68*h)]
      ZStack {
        palette.border.opacity(0.6)
        Canvas { ctx, size in
          for block in [CGRect(x: 0.06,y: 0.08,width: 0.26,height: 0.18), CGRect(x: 0.4,y: 0.06,width: 0.32,height: 0.14),
            CGRect(x: 0.08,y: 0.4,width: 0.2,height: 0.24), CGRect(x: 0.5,y: 0.36,width: 0.4,height: 0.18),
            CGRect(x: 0.32,y: 0.52,width: 0.14,height: 0.16)] {
            ctx.fill(Path(roundedRect: block.applying(.init(scaleX: size.width, y: size.height)), cornerRadius: 5), with: .color(palette.frame))
          }
          var river = Path()
          river.move(to: CGPoint(x: -8, y: 0.68*h))
          river.addQuadCurve(to: CGPoint(x: w+8,y: 0.84*h), control: CGPoint(x: 0.5*w,y: h))
          ctx.stroke(river, with: .color(Color.cyan.opacity(0.24)), lineWidth: 12)
        }
        Path { p in
          p.move(to: pins[0]); p.addQuadCurve(to: pins[1], control: CGPoint(x: w*0.42,y: h*0.09))
          p.addQuadCurve(to: pins[2], control: CGPoint(x: w*0.79,y: h*0.42))
        }.trim(from: 0, to: drawn || reduced ? 1 : 0).stroke(palette.primaryText, lineWidth: 2)
        ForEach(pins.indices, id: \.self) { i in
          Text(String(i+1)).font(.caption2.bold()).foregroundStyle(Color.black).frame(width: 18,height: 18)
            .background(Color("AccentColor"), in: Circle()).position(pins[i])
        }
      }.clipShape(.rect(cornerRadius: 10))
    }
  }
}

struct OnboardingOpener: View {
  let palette: HomeChromePalette
  @Binding var viewedPages: Set<Int>
  @Environment(\.copy) private var copy
  @Environment(\.accessibilityReduceMotion) private var reduced
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
  @Environment(\.dynamicTypeSize) private var type
  @Environment(\.scenePhase) private var phase
  @Environment(\.colorScheme) private var scheme
  @State private var position: Int? = 0
  private var page: Int { ((position ?? 0) + photos.count) % photos.count }
  @State private var interacted = false
  private let photos = ["opener-explore", "opener-map", "opener-calendar"]
  private let pages = ["onboarding.openerSave", "onboarding.openerFile", "onboarding.openerPlan"]
  private var captions: [String] { pages.map { copy($0 + "Title") + " " + copy($0 + "Accent") } }

  var body: some View {
    VStack(spacing: 6) {
      BrandLockup(palette: palette)
      Text(copy("opener.tagline")).font(.subheadline)
        .foregroundStyle(palette.muted).multilineTextAlignment(.center).frame(maxWidth: .infinity)
      GeometryReader { bounds in
        let bezel: CGFloat = 5
        let screenWidth = min(bounds.size.width * 0.62, bounds.size.height * 640 / 1391) - bezel * 2
        let stride = screenWidth + bezel * 2 + 22
        ScrollViewReader { reader in
          ScrollView(.horizontal) {
            HStack(spacing: 0) {
              ForEach(-1...photos.count, id: \.self) { slot in
                let i = (slot + photos.count) % photos.count
                let radius = screenWidth * 0.135
                FirstRunPicture(name: photos[i], ext: "webp").scaledToFill()
                  .frame(width: screenWidth, height: screenWidth * 1391 / 640)
                  .clipShape(.rect(cornerRadius: radius, style: .continuous))
                  .padding(bezel)
                  .background(scheme == .dark ? Color(white: 0.055) : palette.foreground,
                    in: .rect(cornerRadius: radius + bezel, style: .continuous))
                  .overlay {
                    RoundedRectangle(cornerRadius: radius + bezel, style: .continuous)
                      .strokeBorder(palette.border, lineWidth: scheme == .dark ? 1 : 0)
                  }
                  .frame(width: stride, height: bounds.size.height)
                  .scrollTransition(.interactive, axis: .horizontal) { card, phase in
                    card.scaleEffect(1 - abs(phase.value) * 0.08).opacity(1 - abs(phase.value) * 0.78)
                  }
                  .id(slot)
              }
            }.scrollTargetLayout()
          }.scrollIndicators(.hidden)
            .contentMargins(.horizontal, (bounds.size.width - stride)/2, for: .scrollContent)
            .scrollTargetBehavior(.viewAligned(limitBehavior: .alwaysByOne)).scrollPosition(id: $position, anchor: .center)
            .onScrollPhaseChange { _, next in
              if next == .idle, let position, !photos.indices.contains(position) { self.position = page }
            }
            .simultaneousGesture(DragGesture(minimumDistance: 8).onChanged { _ in interacted = true })
            .task(id: bounds.size) {
              guard bounds.size.width > 0 else { return }
              await Task.yield()
              reader.scrollTo(position ?? 0, anchor: .center)
            }
        }
      }.frame(minHeight: 304)
        .padding(.horizontal, -24)
        .accessibilityElement(children: .ignore).accessibilityLabel(captions[page])
        .accessibilityValue(copy(pages[page] + "Body"))
        .accessibilityAdjustableAction { direction in
          interacted = true
          switch direction {
          case .increment: position = (page + 1) % photos.count
          case .decrement: position = (page + photos.count - 1) % photos.count
          @unknown default: break
          }
        }
      ZStack {
        ForEach(captions, id: \.self) { Text($0).hidden() }
        Text(captions[page])
      }.displayFont(.title).multilineTextAlignment(.center).padding(.top, 10)
      PageDots(count: photos.count, page: page, palette: palette).padding(.top, 4)
    }.frame(maxWidth: .infinity)
    .onChange(of: page, initial: true) { _, page in
      if viewedPages.insert(page).inserted { Analytics.capture("onboarding_opener_page_viewed", ["page_index": page, "flow_version": OnboardingProgress.flowVersion]) }
    }
    .task(id: phase == .active && !interacted && !reduced && !voiceOver && !type.isAccessibilitySize) {
      guard phase == .active && !interacted && !reduced && !voiceOver && !type.isAccessibilitySize else { return }
      while !Task.isCancelled {
        do { try await Task.sleep(for: .seconds(5)) } catch { return }
        withAnimation(.easeInOut(duration: 0.6)) { position = page + 1 }
      }
    }
  }
}

struct PageDots: View {
  let count: Int
  let page: Int
  let palette: HomeChromePalette

  var body: some View {
    HStack(spacing: 5) {
      ForEach(0..<count, id: \.self) { i in
        Capsule().fill(i == page ? palette.foreground : palette.muted.opacity(0.28))
          .frame(width: i == page ? 14 : 5, height: 5)
      }
    }.animation(.snappy(duration: 0.2), value: page).accessibilityHidden(true)
  }
}

struct FirstRunPillStyle: ButtonStyle {
  @Environment(\.isEnabled) private var enabled

  func makeBody(configuration: Configuration) -> some View {
    configuration.label.opacity(enabled ? (configuration.isPressed ? 0.78 : 1) : 0.4)
  }
}

struct PracticeShareGuide: View {
  let complete: () -> Void
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @State private var stage = 0
  @State private var height: CGFloat = 220

  var body: some View {
    VStack(alignment: .leading, spacing: 18) {
      Text(copy(["aha.coachShare", "aha.coachMore", "aha.coachShelvr"][stage]))
        .font(.title2.bold()).accessibilityAddTraits(.isHeader)
      if stage == 2 {
        Text(copy("aha.sheetApps")).font(.subheadline.weight(.semibold)).foregroundStyle(palette.muted)
        Button(action: complete) {
          HStack {
            FirstRunPicture(name: "first-run-icon", ext: "png").frame(width: 40, height: 40).clipShape(.rect(cornerRadius: 10))
            Text("Shelvr").font(.headline)
          }.frame(maxWidth: .infinity, minHeight: 48, alignment: .leading).padding(10)
            .background(palette.surface, in: .rect(cornerRadius: 16))
            .overlay { RoundedRectangle(cornerRadius: 16).strokeBorder(Color("AccentColor"), lineWidth: 3) }
        }.buttonStyle(.plain)
      } else {
        let items = stage == 0 ? [("aha.sheetStory","plus"), ("aha.shareMessages","message"), ("aha.sheetShareTo","square.and.arrow.up")] :
          [("aha.sheetMail","envelope"), ("aha.sheetNotes","note.text"), ("aha.sheetMore","ellipsis")]
        HStack(alignment: .top) {
          ForEach(items.indices, id: \.self) { i in
            let tile = VStack(spacing: 6) {
              Image(systemName: items[i].1).font(.title2).frame(width: 56, height: 56)
                .background(palette.surface, in: .rect(cornerRadius: 14))
                .overlay { if i == 2 { RoundedRectangle(cornerRadius: 14).strokeBorder(Color("AccentColor"), lineWidth: 3) } }
              Text(copy(items[i].0)).font(.caption).foregroundStyle(palette.muted)
            }.frame(maxWidth: .infinity)
            if i == 2 { Button { stage += 1 } label: { tile }.buttonStyle(.plain) }
            else { tile.opacity(0.6).accessibilityHidden(true) }
          }
        }
      }
    }.foregroundStyle(palette.foreground).padding(24).padding(.top, 12).frame(maxWidth: .infinity, alignment: .leading)
      .fixedSize(horizontal: false, vertical: true)
      .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
      .frame(maxHeight: .infinity, alignment: .top)
      .presentationDetents([.height(height)]).presentationDragIndicator(.visible)
  }
}
