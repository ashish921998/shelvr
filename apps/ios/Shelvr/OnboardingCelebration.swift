import ShelvrInbox
import ShelvrKit
import SwiftUI

struct OnboardingRisingChart: View {
  let lost, goal, now, when: String
  @Environment(\.palette) private var palette
  @Environment(\.copy) private var copy
  @Environment(\.accessibilityReduceMotion) private var reduced
  @State private var drawn: CGFloat = 0
  @State private var areaShown = false
  @State private var goalShown = false
  @State private var tick = 0

  private static let height: CGFloat = 230
  private static let baseline = height - 30
  private static let draw = 1.1
  private static let beats = [0, 0.35, 0.6, 0.8].map { $0 * draw }

  var body: some View {
    GeometryReader { proxy in
      let width = proxy.size.width
      let start = CGPoint(x: width * 0.14, y: Self.baseline * 0.71)
      let end = CGPoint(x: width * 0.84, y: Self.baseline * 0.25)
      ZStack(alignment: .topLeading) {
        ForEach([0.25, 0.48, 0.71, 1], id: \.self) { at in
          Path { $0.move(to: CGPoint(x: 0, y: Self.baseline * at)); $0.addLine(to: CGPoint(x: width, y: Self.baseline * at)) }
            .stroke(palette.border, lineWidth: 1)
        }
        RisingCurve(closed: true, baseline: Self.baseline)
          .fill(LinearGradient(colors: [Color("AccentColor").opacity(0.04), Color("AccentColor").opacity(0.34)],
            startPoint: UnitPoint(x: 0.14, y: 0), endPoint: UnitPoint(x: 0.84, y: 0)))
          .mask(LinearGradient(colors: [.black, .black.opacity(0.15)], startPoint: .top, endPoint: .bottom))
          .opacity(areaShown ? 1 : 0)
        dashed(from: start, color: .red, dash: [3, 4])
        dashed(from: end, color: palette.primaryText, dash: [4, 4]).opacity(goalShown ? 1 : 0)
        RisingCurve(closed: false, baseline: Self.baseline).trim(from: 0, to: drawn)
          .stroke(LinearGradient(stops: [.init(color: .red, location: 0.14), .init(color: Color("AccentColor"), location: 0.55),
            .init(color: palette.primaryText, location: 0.84)], startPoint: .leading, endPoint: .trailing),
            style: StrokeStyle(lineWidth: 4, lineCap: .round))
        if tick > Self.beats.count {
          OnboardingConfetti().offset(x: end.x - 120, y: end.y - 120)
        }
        dot(at: start, radius: 6, color: .red)
        dot(at: end, radius: 7, color: palette.primaryText, scale: goalShown ? 1 : 0.2)
          .opacity(goalShown ? 1 : 0)
        pill(lost, color: .red, width: width, alignment: .leading, bottom: start.y - 14)
        pill(goal, color: palette.primaryText, width: width, alignment: .trailing, bottom: end.y - 14)
          .scaleEffect(goalShown ? 1 : 0.6, anchor: .bottomTrailing).opacity(goalShown ? 1 : 0)
        axis(now, color: .red).offset(x: start.x - 14, y: Self.baseline + 8)
        axis(when, color: palette.primaryText).frame(width: end.x + 14, alignment: .trailing).offset(y: Self.baseline + 8)
      }
    }
    .frame(height: Self.height)
    .accessibilityElement(children: .ignore)
    .accessibilityAddTraits(.isImage)
    .accessibilityLabel(copy("onboardingChart.chartLabel", ["lost": lost, "goal": goal, "when": when]))
    .sensoryFeedback(trigger: tick) { _, tick in
      tick > Self.beats.count ? .success : .impact(weight: tick == Self.beats.count ? .medium : .light)
    }
    .task {
      guard tick == 0 else { return }
      if reduced {
        drawn = 1; areaShown = true; goalShown = true
        tick = Self.beats.count + 1
        return
      }
      withAnimation(.easeInOut(duration: Self.draw)) { drawn = 1 }
      withAnimation(.easeOut(duration: Self.draw * 0.6).delay(Self.draw * 0.4)) { areaShown = true }
      var elapsed = 0.0
      for at in Self.beats + [Self.draw] {
        guard (try? await Task.sleep(for: .seconds(at - elapsed))) != nil else { return }
        elapsed = at
        tick += 1
        if tick == Self.beats.count { withAnimation(.spring(duration: 0.45, bounce: 0.45)) { goalShown = true } }
      }
    }
  }

  private func dashed(from point: CGPoint, color: Color, dash: [CGFloat]) -> some View {
    Path { $0.move(to: CGPoint(x: point.x, y: point.y + 8)); $0.addLine(to: CGPoint(x: point.x, y: Self.baseline)) }
      .stroke(color, style: StrokeStyle(lineWidth: 1.5, dash: dash))
  }

  private func dot(at point: CGPoint, radius: CGFloat, color: Color, scale: CGFloat = 1) -> some View {
    Circle().fill(color).frame(width: radius * 2, height: radius * 2).scaleEffect(scale).offset(x: point.x - radius, y: point.y - radius)
  }

  private func pill(_ text: String, color: Color, width: CGFloat, alignment: Alignment, bottom: CGFloat) -> some View {
    Text(text).font(.subheadline.weight(.semibold)).foregroundStyle(palette.background)
      .lineLimit(1).minimumScaleFactor(0.7)
      .padding(.vertical, 6).padding(.horizontal, 10)
      .background(color, in: .rect(cornerRadius: 10, style: .continuous))
      .frame(maxWidth: width * 0.48, alignment: alignment)
      .frame(width: width, alignment: alignment)
      .alignmentGuide(.top) { $0[.bottom] - bottom }
  }

  private func axis(_ text: String, color: Color) -> some View {
    Text(text).font(.subheadline.weight(.semibold)).foregroundStyle(color).lineLimit(1).minimumScaleFactor(0.7)
  }
}

private nonisolated struct RisingCurve: Shape {
  let closed: Bool
  let baseline: CGFloat

  func path(in rect: CGRect) -> Path {
    let width = rect.width
    let start = CGPoint(x: width * 0.14, y: baseline * 0.71)
    let end = CGPoint(x: width * 0.84, y: baseline * 0.25)
    var path = Path()
    path.move(to: start)
    path.addCurve(to: end, control1: CGPoint(x: width * 0.45, y: start.y - 4), control2: CGPoint(x: width * 0.7, y: baseline * 0.6))
    if closed {
      path.addLine(to: CGPoint(x: end.x, y: baseline))
      path.addLine(to: CGPoint(x: start.x, y: baseline))
      path.closeSubpath()
    }
    return path
  }
}

struct OnboardingConfetti: View {
  var besideTitle = false
  @Environment(\.accessibilityReduceMotion) private var reduced
  @Environment(\.palette) private var palette
  @State private var start: Date?

  var body: some View {
    ZStack {
      if let start, !reduced {
        TimelineView(.animation) { timeline in
          let elapsed = timeline.date.timeIntervalSince(start)
          Canvas { context, size in
            let colors = [Color("AccentColor"), palette.tripDay(1), palette.tripDay(2), Color("AccentColor"), palette.tripDay(3)]
            for piece in OnboardingBurst.pieces {
              guard let frame = piece.frame(at: elapsed, besideTitle: besideTitle), frame.opacity > 0 else { continue }
              var layer = context
              layer.opacity = frame.opacity
              layer.translateBy(x: size.width / 2 + frame.x, y: size.height / 2 + frame.y)
              let color = colors[piece.index % colors.count]
              layer.scaleBy(x: frame.scale, y: frame.scale)
              if piece.index.isMultiple(of: 7) {
                layer.rotate(by: .radians(0.26 * sin(frame.angle)))
                layer.fill(Self.star, with: .color(Color("AccentColor")))
              } else if piece.index.isMultiple(of: 3) {
                layer.fill(Path(ellipseIn: CGRect(x: -2.4, y: -2.4, width: 4.8, height: 4.8)), with: .color(color))
              } else {
                layer.rotate(by: .radians(frame.angle))
                layer.scaleBy(x: 0.3 + 0.7 * abs(cos(frame.angle * 1.7)), y: 1)
                let length = CGFloat(7 + piece.index % 5)
                layer.fill(Path(roundedRect: CGRect(x: -2, y: -length / 2, width: 4, height: length), cornerRadius: 1.5),
                  with: .color(color))
              }
            }
          }
        }
      }
    }
    .frame(width: 240, height: 240)
    .allowsHitTesting(false)
    .accessibilityHidden(true)
    .task {
      guard !reduced else { return }
      start = Date()
      try? await Task.sleep(for: .seconds(OnboardingBurst.duration))
      start = nil
    }
  }

  private static let star = Path { path in
    path.move(to: CGPoint(x: 0, y: -7))
    for point in [CGPoint(x: 5, y: 0), CGPoint(x: 0, y: 7), CGPoint(x: -5, y: 0), CGPoint(x: 0, y: -7)] {
      path.addQuadCurve(to: point, control: .zero)
    }
    path.closeSubpath()
  }
}
