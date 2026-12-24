import ShelvrKit
import SwiftUI

struct PlanPostcard: View {
  let plan: FirstPlan
  @Environment(\.palette) private var palette

  var body: some View {
    GeometryReader { bounds in
      HStack(spacing: 3) {
        ForEach(Array(plan.coverImages.enumerated()), id: \.element) { index, name in
          Color.clear
            .frame(width: (bounds.size.width - 3) * (index == 0 ? 0.6 : 0.4))
            .overlay { FirstRunPicture(name: name, ext: "jpg").scaledToFill() }
            .clipped()
        }
      }
    }
    .frame(height: 126)
    .clipped()
    .overlay(alignment: .topTrailing) {
      Image(systemName: plan.trip ? "airplane" : "heart.fill")
        .font(.body).foregroundStyle(palette.primaryText)
        .frame(width: 36, height: 36)
        .overlay { Circle().strokeBorder(palette.primaryText, style: StrokeStyle(lineWidth: 1.5, dash: [3, 2])) }
        .padding(3).background(palette.surface, in: Circle())
        .rotationEffect(.degrees(-14)).padding(ShelvrStyle.Space.row)
    }
    .accessibilityHidden(true)
  }
}
