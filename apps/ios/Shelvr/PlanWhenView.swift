import ShelvrKit
import SwiftUI

struct PlanWhenView: View {
  let city: String
  let listID: String?
  let from: String
  let open: (AppLink) -> Void
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @State private var picking = false
  @State private var day = Date.now
  @State private var opened = false

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 12) {
        VStack(alignment: .leading, spacing: 4) {
          Text(copy("plan.whenTitle")).font(.title2.bold()).foregroundStyle(palette.foreground)
            .accessibilityAddTraits(.isHeader)
          Text(copy("plan.whenBody", ["city": city])).font(.subheadline).foregroundStyle(palette.muted)
        }
        .padding(.bottom, 6)
        if picking { dayPicker } else { choices }
      }
      .padding(20)
    }
    .background(palette.background.ignoresSafeArea())
    .presentationDetents(picking ? [.large] : [.medium, .large])
    .presentationDragIndicator(.visible)
    .task {
      if !opened { opened = true; Analytics.capture("go_out_opened", ["shared": listID != nil, "from": from]) }
    }
  }

  @ViewBuilder private var choices: some View {
    HomeActionCard(title: copy("plan.whenTonight"), detail: copy("homePlaces.planDateHint"),
      symbol: "moon.stars.fill", palette: palette) { start(.evening(.today()), when: "tonight") }
    HomeActionCard(title: copy("plan.whenDay"), detail: copy("plan.whenDayDetail"),
      symbol: "calendar", palette: palette) { picking = true }
    HomeActionCard(title: copy("plan.whenDays"), detail: copy("goOut.tripDetail"),
      symbol: "suitcase.fill", palette: palette) { start(.trip, when: "days") }
  }

  @ViewBuilder private var dayPicker: some View {
    DatePicker(copy("plan.whenDay"), selection: $day, in: Date.now..., displayedComponents: .date)
      .datePickerStyle(.graphical)
      .tint(palette.primaryText)
      .padding(8)
      .background(palette.surface, in: RoundedRectangle(cornerRadius: 18))
    Button { start(.evening(.today(now: max(day, .now))), when: "day") } label: {
      Text(copy("plan.whenPlanDay")).bold().frame(maxWidth: .infinity)
    }
    .inkButton(palette)
    Button(copy("common.back")) { picking = false }
      .frame(maxWidth: .infinity)
      .foregroundStyle(palette.muted)
  }

  private func start(_ start: AppLink.PlanStart, when: String) {
    let kind = if case .trip = start { "trip" } else { "date" }
    Analytics.capture("city_plan_started", ["kind": kind, "when": when, "from": from])
    open(.plan(start, city: city, listID: listID))
  }
}
