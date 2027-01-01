import ShelvrInbox
import SwiftUI

enum TripSheetDetent: Int, Comparable {
  case peek, half, full

  static func < (lhs: Self, rhs: Self) -> Bool { lhs.rawValue < rhs.rawValue }
}

struct TripSheetHeights {
  let peek, half, full: CGFloat

  init(total: CGFloat) {
    full = max(0, total - 8)
    half = min(full, total * 0.5)
    peek = min(half, 190)
  }

  subscript(_ detent: TripSheetDetent) -> CGFloat {
    switch detent {
    case .peek: peek
    case .half: half
    case .full: full
    }
  }

  func nearest(to height: CGFloat) -> TripSheetDetent {
    [TripSheetDetent.peek, .half, .full].min { abs(self[$0] - height) < abs(self[$1] - height) } ?? .half
  }
}

struct TripSheet<Header: View, Content: View>: View {
  @Binding var detent: TripSheetDetent
  let heights: TripSheetHeights
  @ViewBuilder let header: Header
  @ViewBuilder let content: Content
  @GestureState private var drag: CGFloat = 0
  @Environment(\.palette) private var palette
  @Environment(\.copy) private var copy
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    let height = min(heights.full, max(heights.peek * 0.6, heights[detent] - drag))
    VStack(spacing: 0) {
      VStack(spacing: 0) {
        grabber
        header
      }
      .contentShape(Rectangle())
      .gesture(DragGesture(minimumDistance: 8)
        .updating($drag) { value, state, _ in state = value.translation.height }
        .onEnded { value in
          let target = heights[detent] - value.predictedEndTranslation.height
          withAnimation(.snappy) { detent = heights.nearest(to: target) }
        })
      .layoutPriority(typeSize.isAccessibilitySize ? 0 : 1)
      content.frame(maxHeight: .infinity, alignment: .top)
    }
    .frame(height: height, alignment: .top)
    .frame(maxWidth: .infinity)
    .background {
      UnevenRoundedRectangle(topLeadingRadius: 28, topTrailingRadius: 28, style: .continuous)
        .fill(palette.background)
        .shadow(color: palette.shadow.opacity(0.16), radius: 10, y: -2)
        .ignoresSafeArea(edges: .bottom)
    }
    .animation(.snappy, value: drag == 0)
  }

  private var grabber: some View {
    Button {
      withAnimation(.snappy) { detent = detent == .full ? .peek : detent == .peek ? .half : .full }
    } label: {
      Capsule().fill(palette.muted.opacity(0.45)).frame(width: 36, height: 5)
        .frame(maxWidth: .infinity, minHeight: 24)
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityLabel(copy(detent == .full ? "common.hide" : "cityMap.showList"))
  }
}
