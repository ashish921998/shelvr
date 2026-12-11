import Foundation

public struct TripSetup: Sendable, Equatable {
  public enum Step: Sendable, Equatable { case place, when, how, stay }
  public enum Timing: Sendable, Equatable { case dates(start: Date, end: Date), days(Int) }
  public enum Start: Sendable, Equatable { case build, blank }

  public static let interestOptions = ["food", "coffee", "drinks", "culture", "sights", "outdoors", "shopping"]
  public static let paces = ["easy", "balanced", "packed"]
  public static let dayChoices = [2, 3, 4, 5, 7]
  public static let maxDays = 15

  public let fixedPlace: Bool
  public let listID: String?
  public var city: String
  public var countries: [String]
  public var timing: Timing? = .days(3)
  public var start: Start
  public var pace = "balanced"
  public var interests: Set<String> = ["food", "coffee", "sights"]
  public private(set) var step: Step
  public private(set) var startAnswered = false

  public init(city: String, listID: String? = nil, countries: [String] = []) {
    let place = city.trimmingCharacters(in: .whitespacesAndNewlines)
    self.city = place
    self.listID = listID
    self.countries = countries
    fixedPlace = !place.isEmpty
    start = place.isEmpty && listID == nil ? .blank : .build
    step = place.isEmpty ? .place : .when
  }

  public var steps: [Step] {
    (fixedPlace ? [] : [.place]) + [.when] + (city.isEmpty && !countries.isEmpty ? [] : [.how]) + [.stay]
  }

  public var position: Int { steps.firstIndex(of: step) ?? 0 }
  public var isLast: Bool { step == steps.last }
  public var canStartBlank: Bool { listID == nil }
  public var canBuild: Bool { !city.isEmpty }

  public var dayCount: Int? {
    switch timing {
    case let .dates(start, end): BlankTrip.dayCount(start: start, end: end)
    case let .days(count): count
    case nil: nil
    }
  }

  public var startDate: Date? {
    if case let .dates(start, _) = timing { start } else { nil }
  }

  public var canContinue: Bool {
    switch step {
    case .place: !city.isEmpty || !countries.isEmpty
    case .when: dayCount.map { (1...Self.maxDays).contains($0) } ?? false
    case .how: start == .build ? canBuild && !interests.isEmpty : canStartBlank
    case .stay: true
    }
  }

  public mutating func chooseCity(_ name: String, country: String?) {
    city = name.trimmingCharacters(in: .whitespacesAndNewlines)
    countries = country.map { [$0] } ?? []
    startAnswered = false
    if start == .blank, listID == nil, !city.isEmpty { start = .build }
  }

  public mutating func startBlankWithoutSaves() {
    if canStartBlank, !startAnswered, [.place, .when].contains(step) { start = .blank }
  }

  public mutating func chooseCountries(_ codes: [String], keepingCity: Bool) {
    countries = codes
    if !keepingCity, !fixedPlace { city = "" }
    if city.isEmpty { start = .blank }
  }

  public mutating func toggle(_ interest: String) {
    if interests.contains(interest) {
      if interests.count > 1 { interests.remove(interest) }
    } else if Self.interestOptions.contains(interest) { interests.insert(interest) }
  }

  @discardableResult public mutating func advance() -> Bool {
    guard canContinue, let next = steps.dropFirst(position + 1).first else { return false }
    if step == .how { startAnswered = true }
    step = next
    return true
  }

  public var answered: [Step] { Array(steps.prefix(position)) }

  @discardableResult public mutating func revisit(_ target: Step) -> Bool {
    guard let index = steps.firstIndex(of: target), index < position else { return false }
    step = target
    return true
  }

  @discardableResult public mutating func goBack() -> Bool {
    guard position > 0 else { return false }
    step = steps[position - 1]
    return true
  }

  public var orderedInterests: [String] { Self.interestOptions.filter(interests.contains) }

  public static func lastDay(from start: Date, calendar: Calendar = .current) -> Date {
    calendar.date(byAdding: .day, value: maxDays - 1, to: start) ?? start
  }

  public static func clampedEnd(start: Date, end: Date, calendar: Calendar = .current) -> Date {
    min(lastDay(from: start, calendar: calendar), max(start, end))
  }

  public static func knownCountry(_ city: String) -> String? {
    let name = city.trimmingCharacters(in: .whitespacesAndNewlines)
    return StampCity.catalog.first { entry in
      entry.names.contains { $0.compare(name, options: [.caseInsensitive, .diacriticInsensitive]) == .orderedSame }
    }?.country
  }

  public static func country(inLabel label: String, locale: String) -> String? {
    guard let last = label.split(separator: ",").last, label.contains(",") else { return nil }
    let name = last.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !name.isEmpty else { return nil }
    let locales = [Locale(identifier: locale), Locale(identifier: "en")]
    return BlankTrip.countryCodes.first { code in
      locales.contains { place in
        place.localizedString(forRegionCode: code)?
          .compare(name, options: [.caseInsensitive, .diacriticInsensitive]) == .orderedSame
      }
    }
  }
}
