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

struct BrandIcon: View {
  @ScaledMetric(relativeTo: .largeTitle) private var icon: CGFloat = 34

  var body: some View {
    FirstRunPicture(name: "first-run-icon", ext: "png").frame(width: icon, height: icon)
      .clipShape(.rect(cornerRadius: icon * 0.22, style: .continuous))
  }
}

struct BrandLockup: View {
  let palette: HomeChromePalette
  nonisolated static let spacing: CGFloat = 9

  static var wordmark: some View {
    Text("shelvr").wordmarkFont(38)
  }

  static func row<Label: View>(palette: HomeChromePalette, @ViewBuilder label: () -> Label) -> some View {
    HStack(spacing: spacing) {
      BrandIcon()
      label()
    }.foregroundStyle(palette.foreground).accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
  }

  var body: some View {
    Self.row(palette: palette) { Self.wordmark }
  }
}

struct SignInLandscape: View {
  @Environment(\.colorScheme) private var scheme
  @Environment(\.palette) private var palette

  var body: some View {
    GeometryReader { bounds in
      FirstRunPicture(name: scheme == .dark ? "alpine-night" : "alpine-day", ext: "webp")
        .scaledToFill()
        .frame(width: bounds.size.width, height: bounds.size.height, alignment: .center)
        .clipped()
        .overlay {
          LinearGradient(stops: [
            .init(color: palette.background.opacity(0), location: LaunchTimeline.fadeStart),
            .init(color: palette.background, location: 1)
          ], startPoint: .top, endPoint: .bottom)
        }
    }
    .accessibilityHidden(true)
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
        let sway: Double = reduced ? 0 : 1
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
                    card.scaleEffect(1 - sway * abs(phase.value) * 0.08).opacity(1 - abs(phase.value) * 0.78)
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

struct PracticeShareGuide: View {
  let choosingDestination: () -> Void
  let complete: () -> Void
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @State private var stage = 0
  @State private var height: CGFloat = 220

  var body: some View {
    VStack(alignment: .leading, spacing: 18) {
      Text(copy(stage == 0 ? "aha.coachShare" : "aha.coachShelvr"))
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
      } else if stage == 1 {
        HStack(alignment: .top, spacing: ShelvrStyle.Space.row) {
          FirstRunPicture(name: "source-messages", ext: "png").placeTile().accessibilityHidden(true)
          FirstRunPicture(name: "source-notes", ext: "png").placeTile().accessibilityHidden(true)
          Button(action: complete) {
            VStack {
              FirstRunPicture(name: "first-run-icon", ext: "png").placeTile()
                .overlay { RoundedRectangle(cornerRadius: ShelvrStyle.Radius.tile).strokeBorder(ShelvrStyle.accent, lineWidth: 3) }
              Text("Shelvr").font(.caption.bold())
            }
          }.buttonStyle(.plain).frame(maxWidth: .infinity)
          Button { stage = 2 } label: {
            VStack {
              Image(systemName: "ellipsis").frame(width: ShelvrStyle.tileSide, height: ShelvrStyle.tileSide)
                .background(palette.surface).placeTile()
              Text(copy("aha.sheetMore")).font(.caption)
            }
          }.buttonStyle(.plain)
        }
      } else {
        let items = [("aha.sheetStory","plus"), ("aha.shareMessages","message"), ("aha.sheetShareTo","square.and.arrow.up")]
        HStack(alignment: .top) {
          ForEach(items.indices, id: \.self) { i in
            let tile = VStack(spacing: 6) {
              Image(systemName: items[i].1).font(.title2).frame(width: 56, height: 56)
                .background(palette.surface, in: .rect(cornerRadius: 14))
                .overlay { if i == 2 { RoundedRectangle(cornerRadius: 14).strokeBorder(Color("AccentColor"), lineWidth: 3) } }
              Text(copy(items[i].0)).font(.caption).foregroundStyle(palette.muted)
            }.frame(maxWidth: .infinity)
            if i == 2 { Button { stage += 1; choosingDestination() } label: { tile }.buttonStyle(.plain) }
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
