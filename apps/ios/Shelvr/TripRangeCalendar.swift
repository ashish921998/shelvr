import ShelvrKit
import SwiftUI

struct TripRangeCalendar: View {
  let start: Date?
  let end: Date?
  let pick: (Date) -> Void
  @Environment(\.copy) private var copy
  @Environment(\.palette) private var palette
  @State private var month: Date

  private var calendar: Calendar {
    var calendar = Calendar.current
    calendar.locale = Locale(identifier: copy.locale)
    return calendar
  }

  init(start: Date?, end: Date?, pick: @escaping (Date) -> Void) {
    self.start = start
    self.end = end
    self.pick = pick
    let anchor = start ?? .now
    _month = State(initialValue: Calendar.current.dateInterval(of: .month, for: anchor)?.start ?? anchor)
  }

  var body: some View {
    VStack(spacing: 10) {
      HStack {
        Text(month.formatted(.dateTime.month(.wide).year().locale(Locale(identifier: copy.locale))))
          .font(.headline).foregroundStyle(palette.foreground)
          .accessibilityAddTraits(.isHeader)
        Spacer()
        monthButton(-1, symbol: "chevron.left").disabled(month <= thisMonth)
        monthButton(1, symbol: "chevron.right")
      }
      HStack(spacing: 0) {
        ForEach(Array(weekdaySymbols.enumerated()), id: \.offset) { _, symbol in
          Text(symbol).font(.caption.weight(.semibold)).foregroundStyle(palette.muted).frame(maxWidth: .infinity)
        }
      }
      .accessibilityHidden(true)
      LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 0), count: 7), spacing: 4) {
        ForEach(Array(cells.enumerated()), id: \.offset) { _, day in
          if let day { cell(day) } else { Color.clear.frame(height: 40) }
        }
      }
    }
    .onChange(of: end) { _, end in
      guard let end, !calendar.isDate(end, equalTo: month, toGranularity: .month) else { return }
      withAnimation(.snappy) { month = calendar.dateInterval(of: .month, for: end)?.start ?? end }
    }
    .simultaneousGesture(DragGesture(minimumDistance: 30).onEnded { drag in
      guard abs(drag.translation.width) > abs(drag.translation.height) * 2 else { return }
      if drag.translation.width < -40 { shift(1) }
      else if drag.translation.width > 40, month > thisMonth { shift(-1) }
    })
  }

  private var thisMonth: Date { calendar.dateInterval(of: .month, for: .now)?.start ?? .now }
  private var today: Date { calendar.startOfDay(for: .now) }

  private var weekdaySymbols: [String] {
    let symbols = calendar.veryShortStandaloneWeekdaySymbols
    let first = calendar.firstWeekday - 1
    return Array(symbols[first...] + symbols[..<first])
  }

  private var cells: [Date?] {
    guard let range = calendar.range(of: .day, in: .month, for: month) else { return [] }
    let lead = (calendar.component(.weekday, from: month) - calendar.firstWeekday + 7) % 7
    return Array(repeating: nil, count: lead) + range.compactMap { calendar.date(byAdding: .day, value: $0 - 1, to: month) }
  }

  private func monthButton(_ step: Int, symbol: String) -> some View {
    Button { shift(step) } label: {
      Image(systemName: symbol).font(.subheadline.weight(.semibold)).frame(width: 36, height: 36)
        .foregroundStyle(palette.foreground)
        .background(palette.background, in: Circle())
    }
    .buttonStyle(HomeChromePressStyle())
    .accessibilityLabel(copy(step < 0 ? "tripSetup.previousMonth" : "tripSetup.nextMonth"))
  }

  private func shift(_ step: Int) {
    if let next = calendar.date(byAdding: .month, value: step, to: month) {
      withAnimation(.snappy) { month = next }
    }
  }

  private func cell(_ day: Date) -> some View {
    let past = day < today
    let isStart = start.map { calendar.isDate($0, inSameDayAs: day) } ?? false
    let isEnd = end.map { calendar.isDate($0, inSameDayAs: day) } ?? false
    let inside = start.map { day > $0 } ?? false && end.map { day < $0 } ?? false
    let edge = isStart || isEnd
    return Button { pick(day) } label: {
      Text(day.formatted(.dateTime.day().locale(Locale(identifier: copy.locale))))
        .font(.subheadline.weight(edge ? .bold : .regular))
        .monospacedDigit()
        .frame(maxWidth: .infinity, minHeight: 40)
        .foregroundStyle(edge ? palette.onInk : past ? palette.muted.opacity(0.5) : palette.foreground)
        .background {
          band(isStart: isStart, isEnd: isEnd, inside: inside)
          if edge { Circle().fill(palette.ink).frame(width: 38, height: 38) }
        }
    }
    .buttonStyle(.plain)
    .disabled(past)
    .accessibilityLabel(day.formatted(.dateTime.weekday(.wide).month(.wide).day().locale(Locale(identifier: copy.locale))))
    .accessibilityAddTraits(edge || inside ? .isSelected : [])
  }

  private func band(isStart: Bool, isEnd: Bool, inside: Bool) -> some View {
    let ranged = start != nil && end != nil && start != end
    let fill = ShelvrStyle.accent.opacity(0.28)
    return HStack(spacing: 0) {
      (inside || (ranged && isEnd) ? fill : .clear)
      (inside || (ranged && isStart) ? fill : .clear)
    }
    .frame(height: 38)
  }
}
