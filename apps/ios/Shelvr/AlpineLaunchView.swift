import ShelvrKit
import SwiftUI

struct LaunchPresentation: ViewModifier {
  @Binding var phase: LaunchTimeline.Phase

  func body(content: Content) -> some View {
    content
      .environment(\.launchPhase, phase)
      .accessibilityHidden(phase != .finished)
      .overlayPreferenceValue(SignInLaunchTarget.self) { target in
        if phase != .finished {
          GeometryReader { screen in
            let destination = LaunchTimeline.Destination(
              landscape: target.landscape.map { screen[$0] },
              wordmark: target.wordmark.map { screen[$0] })
            AlpineLaunchView(screen: screen.size, destination: destination, phase: $phase)
              .mask(alignment: .top) {
                Rectangle().frame(height: phase == .revealing ? destination?.wordmark.maxY : nil)
              }
          }
          .ignoresSafeArea()
          .compositingGroup()
          .allowsHitTesting(phase == .covering)
        }
      }
  }
}

private struct AlpineLaunchView: View {
  let screen: CGSize
  let destination: LaunchTimeline.Destination?
  @Binding var phase: LaunchTimeline.Phase
  @Environment(\.copy) private var copy
  @Environment(\.colorScheme) private var scheme
  @Environment(\.palette) private var palette
  @Environment(\.accessibilityReduceMotion) private var reduced
  @State private var start = ContinuousClock.now
  @State private var season = LaunchSeason.current()

  @State private var artwork: AlpineArt?
  @State private var unavailable = false

  var body: some View {
    ZStack {
      Color(.background).ignoresSafeArea()
      if let art = artwork {
        TimelineView(.animation(minimumInterval: reduced ? 0.1 : 1 / 60)) { _ in
          let frame = LaunchTimeline(elapsed: start.duration(to: .now) / .seconds(1),
            screen: screen, destination: destination, reduced: reduced)
          Canvas { context, size in
            art.draw(context: context, frame: frame, season: season, reduced: reduced)
            if let fade = frame.fade {
              context.fill(Path(CGRect(origin: .zero, size: size)), with: .linearGradient(
                Gradient(colors: [palette.background.opacity(0), palette.background]),
                startPoint: CGPoint(x: 0, y: fade.lowerBound),
                endPoint: CGPoint(x: 0, y: fade.upperBound)))
            }
          }
          .overlay {
            if let target = frame.destination {
              animatedBrand(frame, target: target.wordmark)
            }
          }
          .background {
            GeometryReader { bounds in
              art.map.resizable().scaledToFill()
                .frame(width: bounds.size.width, height: bounds.size.height)
                .clipped()
            }
            .overlay(alignment: .bottom) {
              Text(copy("splash.mapCredit"))
                .font(.caption2).foregroundStyle(palette.muted)
                .multilineTextAlignment(.center)
                .padding(.horizontal, ShelvrStyle.Space.inset)
                .padding(.bottom, 38)
            }
            .opacity(frame.mapOpacity)
          }
          .onChange(of: frame.phase, initial: true) { _, next in
            if next == .finished { finish() } else { phase.advance(to: next) }
          }
        }
        .ignoresSafeArea()
      } else if unavailable {
        LaunchView(finish: finish)
      } else {
        Image(.launchWordmark)
      }
    }
    .contentShape(Rectangle())
    .onTapGesture(perform: finish)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(copy("splash.skip"))
    .accessibilityAddTraits(.isButton)
    .accessibilityAction { finish() }
    .task(id: scheme) {
      let art = await AlpineArt.load(dark: scheme == .dark)
      guard !Task.isCancelled else { return }
      if artwork == nil { start = .now }
      artwork = art
      unavailable = art == nil
    }
  }

  private func finish() {
    withAnimation { phase.advance(to: .finished) }
  }

  private func animatedBrand(_ frame: LaunchTimeline, target: CGRect) -> some View {
    BrandLockup.wordmark
      .fixedSize()
      .foregroundStyle(palette.foreground)
      .scaleEffect(frame.wordmarkWidth / target.width)
      .overlay(alignment: .leading) {
        BrandIcon()
          .scaleEffect(frame.iconProgress, anchor: .trailing)
          .opacity(frame.iconProgress)
          .alignmentGuide(.leading) { $0.width + BrandLockup.spacing }
          .offset(x: (target.width - frame.wordmarkWidth) / 2)
      }
      .position(frame.wordmarkCenter)
      .opacity(frame.wordmarkOpacity)
  }
}

private struct AlpineArt {
  let map: Image
  let landscape: Image
  let dark: Bool

  static func load(dark: Bool) async -> Self? {
    let mode = dark ? "night" : "day"
    func picture(_ name: String) async -> Image? {
      guard let url = Bundle.main.url(forResource: "\(name)-\(mode)", withExtension: "webp"),
        let image = await UIImage(contentsOfFile: url.path)?.byPreparingForDisplay()
      else { return nil }
      return Image(uiImage: image)
    }
    guard let map = await picture("alpine-map"), let landscape = await picture("alpine") else {
      return nil
    }
    return Self(map: map, landscape: landscape, dark: dark)
  }

  func draw(context: GraphicsContext, frame: LaunchTimeline, season: LaunchSeason, reduced: Bool) {
    var pen = context
    let progress = frame.ticketProgress
    if frame.settle > 0 { pen.clip(to: Path(frame.artworkFrame)) }
    pen.translateBy(x: frame.artworkFrame.midX, y: frame.artworkFrame.midY)
    pen.scaleBy(x: frame.artworkScale, y: frame.artworkScale)
    pen.translateBy(x: -426, y: -923)
    if progress < 1 {
      route(pen, time: frame.time, progress: progress)
      name(pen, center: CGPoint(x: 426, y: 854), width: 600, opacity: 1 - LaunchTimeline.smooth(progress / 0.17))
      picnic(pen, time: frame.time, progress: progress)
    }
    ticket(pen, time: frame.time, progress: progress, season: season, reduced: reduced, settle: frame.settle)
    if frame.destination == nil {
      name(context, center: frame.wordmarkCenter, width: frame.wordmarkWidth, opacity: frame.wordmarkOpacity)
    }
  }

  private func name(_ context: GraphicsContext, center: CGPoint, width: CGFloat, opacity: Double) {
    guard opacity > 0 else { return }
    var pen = context
    pen.opacity = opacity
    let label = Text(verbatim: "shelvr").font(
      .custom("BricolageGrotesque-DisplayBold", fixedSize: 214)
    )
    .tracking(-6).foregroundColor(Color(.foreground))
    let text = pen.resolve(label)
    let scale = width / text.measure(in: CGSize(width: 1200, height: 400)).width
    pen.translateBy(x: center.x, y: center.y)
    pen.scaleBy(x: scale, y: scale)
    pen.draw(text, at: .zero)
  }

  private func route(_ context: GraphicsContext, time: Double, progress: Double) {
    var pen = context
    pen.opacity = 1 - LaunchTimeline.smooth(progress * 2)
    var path = Path()
    path.move(to: CGPoint(x: 443, y: 428))
    path.addCurve(
      to: CGPoint(x: 652, y: 678), control1: CGPoint(x: 740, y: 340),
      control2: CGPoint(x: 783, y: 580))
    path.addCurve(
      to: CGPoint(x: 143, y: 1133), control1: CGPoint(x: 495, y: 794),
      control2: CGPoint(x: 155, y: 934))
    path.addCurve(
      to: CGPoint(x: 540, y: 1351), control1: CGPoint(x: 134, y: 1290),
      control2: CGPoint(x: 329, y: 1398))
    let ink = ShelvrStyle.accent
    pen.stroke(
      path.trimmedPath(from: 0, to: LaunchTimeline.smooth((time - 0.13) / 0.89)),
      with: .linearGradient(
        Gradient(colors: [ink, .clear, .clear, ink]), startPoint: CGPoint(x: 0, y: 686),
        endPoint: CGPoint(x: 0, y: 1034)),
      style: StrokeStyle(lineWidth: 5, lineCap: .round, dash: [10, 17]))
  }

  private func land(_ pen: inout GraphicsContext, _ value: Double) {
    let t = min(1, max(0, value))
    let remaining = pow(1 - t, 3)
    pen.opacity = LaunchTimeline.smooth(t * 3)
    pen.translateBy(x: 0, y: -34 * remaining)
    pen.rotate(by: .radians(remaining * 0.22))
    let scale = 1 - 0.28 * remaining + 0.04 * sin(.pi * t)
    pen.scaleBy(x: scale, y: scale)
  }

  private func paper(_ path: Path, in pen: inout GraphicsContext, color: Color) {
    var shadow = pen
    shadow.addFilter(.shadow(color: .black.opacity(0.22), radius: 18, y: 14))
    shadow.fill(path, with: .color(color), style: FillStyle(eoFill: true))
    pen.clip(to: path, style: FillStyle(eoFill: true))
  }

  private func picnic(_ context: GraphicsContext, time: Double, progress: Double) {
    guard time > 0.76, progress < 0.47 else { return }
    var pen = context
    pen.translateBy(x: 541, y: 1336)
    pen.rotate(by: .degrees(5))
    land(&pen, (time * 1.35 - 1.03) / 0.48)
    pen.opacity *= 1 - LaunchTimeline.smooth((progress - 0.27) / 0.2)
    let printBounds = CGRect(x: -202, y: -135, width: 404, height: 270)
    let photo = printBounds.insetBy(dx: 14, dy: 14).divided(atDistance: 228, from: .minYEdge).slice
    paper(Path(roundedRect: printBounds, cornerRadius: ShelvrStyle.Radius.tile), in: &pen, color: HomeChromePalette(.light).surface)
    pen.clip(to: Path(photo))
    let height = photo.width * 1846 / 852
    pen.draw(landscape, in: CGRect(x: photo.minX, y: photo.maxY - height, width: photo.width, height: height))
  }

  private func ticket(
    _ context: GraphicsContext, time: Double, progress p: Double, season: LaunchSeason,
    reduced: Bool, settle: Double
  ) {
    var pen = context
    pen.translateBy(x: 300 + 126 * p, y: 459 + 464 * p)
    pen.rotate(by: .radians(-0.14 * (1 - p)))
    land(&pen, time / 0.31)
    let w = 220 + 242 * p
    let h = 146 + 804 * p
    var shape = Path(
      roundedRect: CGRect(x: -w, y: -h, width: 2 * w, height: 2 * h),
      cornerRadius: ShelvrStyle.Radius.card)
    for x in [-w, w] {
      shape.addEllipse(in: CGRect(x: x - 26, y: -26, width: 52, height: 52))
    }
    pen.clip(to: Path(CGRect(x: -w, y: -h, width: 2 * w, height: 2 * h)))
    paper(shape, in: &pen, color: dark ? .brown : .white)
    let zoom = 408.0 / 852 + (LaunchTimeline.ticketZoom - 408.0 / 852) * p
    pen.translateBy(x: -426 * zoom, y: -488 + (488 - 923 * LaunchTimeline.ticketZoom) * p)
    pen.scaleBy(x: zoom, y: zoom)
    let bounds = CGRect(x: 0, y: 0, width: 852, height: 1846)
    pen.clip(to: Path(bounds))
    pen.draw(landscape, in: bounds)
    pen.opacity *= 1 - settle
    if !reduced { atmosphere(&pen, time: time, season: season) }
  }
}

extension AlpineArt {
  private func atmosphere(_ context: inout GraphicsContext, time: Double, season: LaunchSeason) {
    let count =
      switch season {
      case .winter: 153
      case .spring: 44
      case .summer: 42
      case .autumn: 29
      }
    for index in 0..<count {
      let i = Double(index)
      let phase = i * 17.37
      let radius = (sin(i * 7.1) + 1) * 0.5
      let speed = season == .summer ? -42 : 132 + 57 * cos(i * 5.2)
      let drift = season == .winter ? 14.0 : 50
      let x =
        (i * 393.42 + 2000 - time * 39 + drift * sin(time * 1.9 + phase)).truncatingRemainder(
          dividingBy: 1008) - 78
      let y = (i * 837.53 + 1385 + time * speed).truncatingRemainder(dividingBy: 1385)
      guard x > 0, x < 852 else { continue }
      let clear = LaunchTimeline.smooth((abs(y - 514) - 93) / 56)
      var pen = context
      pen.opacity *= clear * LaunchTimeline.smooth((1385 - y) / 185) * LaunchTimeline.smooth(y / 130)
      if pen.opacity == 0 { continue }
      pen.translateBy(x: x, y: y)
      pen.rotate(by: .radians(phase + sin(time * 2.7 + phase)))
      switch season {
      case .winter:
        let r = (1.7 + 4.3 * radius * radius) * (dark ? 0.86 : 1.48)
        let flake = Path(ellipseIn: CGRect(x: -r, y: -r, width: 2 * r, height: 2 * r))
        if !dark { pen.stroke(flake, with: .color(.indigo.opacity(0.38)), lineWidth: r * 0.62) }
        pen.fill(flake, with: .color(.white.opacity(0.82)))
      case .summer:
        pen.opacity *= 0.58 + sin(time * 4 + phase) * 0.4
        pen.fill(
          Path(ellipseIn: CGRect(x: -4, y: -4, width: 8, height: 8)),
          with: .color(ShelvrStyle.accent))
      case .spring, .autumn:
        let autumn = season == .autumn
        let k = (0.71 + radius) * (autumn ? 1.36 : 1.02)
        pen.scaleBy(x: k * (0.36 + 0.64 * abs(cos(phase + time * 2))), y: k)
        let color: Color = autumn ? (index.isMultiple(of: 2) ? .orange : .red) : .pink
        var particle = pen.resolve(Image(systemName: autumn ? "leaf.fill" : "drop.fill"))
        particle.shading = .color(color)
        pen.draw(particle, in: CGRect(x: -10, y: -13, width: 20, height: 26))
      }
    }
    flight(context, time: time)
  }

  private func flight(_ context: GraphicsContext, time: Double) {
    let fraction = min(1, (time - 1.84) / 1.58)
    guard fraction > 0 else { return }
    var pen = context
    pen.opacity *= LaunchTimeline.smooth(fraction * 4)
    var trail = Path()
    trail.move(to: CGPoint(x: 100, y: 346))
    trail.addQuadCurve(to: CGPoint(x: 702, y: 241), control: CGPoint(x: 401, y: 217))
    let tint = dark ? ShelvrStyle.accent : .red
    pen.stroke(
      trail.trimmedPath(from: 0, to: max(0, fraction - 0.07)), with: .color(tint.opacity(0.6)),
      style: StrokeStyle(lineWidth: 2.6, lineCap: .round, dash: [6, 11]))
    pen.translateBy(x: 100 + 602 * fraction, y: 346 - 258 * fraction + 153 * fraction * fraction)
    pen.rotate(by: .radians(atan2(306 * fraction - 258, 602)))
    var plane = pen.resolve(Image(systemName: "airplane"))
    plane.shading = .color(tint)
    pen.draw(plane, in: CGRect(x: -39, y: -35, width: 78, height: 70))
  }
}
