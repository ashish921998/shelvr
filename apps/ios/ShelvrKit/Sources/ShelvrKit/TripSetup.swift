import ConvexMobile
import CoreLocation
import Foundation

public struct TripSetup: Sendable, Equatable {
  public enum Step: Sendable, Equatable { case place, when, likes, stay, review }
  public enum Timing: Sendable, Equatable { case dates(start: Date, end: Date), days(Int) }

  public enum StayKind: String, Sendable, CaseIterable { case hotel, rental, friends }

  public struct Stay: Sendable, Equatable {
    public let kind: StayKind?
    public let name: String
    public let area: String?
    public let lat: Double?
    public let lng: Double?

    public init(kind: StayKind?, name: String, area: String? = nil, lat: Double? = nil, lng: Double? = nil) {
      self.kind = kind
      self.name = name
      self.area = area
      self.lat = lat
      self.lng = lng
    }

    public var arguments: [String: ConvexEncodable?] {
      var args: [String: ConvexEncodable?] = ["name": name]
      if let point { args["lat"] = point.lat; args["lng"] = point.lng }
      return args
    }

    public var point: (lat: Double, lng: Double)? {
      guard let lat, let lng else { return nil }
      return (lat, lng)
    }
  }

  public struct InterestGroup: Sendable, Equatable, Identifiable {
    public let id: String
    public let interests: [String]
  }

  public static let interestOptions = ["food", "coffee", "drinks", "culture", "sights", "outdoors", "shopping"]
  public static let mainGroups = [
    InterestGroup(id: "foodCoffee", interests: ["food", "coffee"]),
    InterestGroup(id: "museumsArt", interests: ["culture"]),
    InterestGroup(id: "walksOutdoors", interests: ["outdoors"]),
  ]
  public static let moreGroups = [
    InterestGroup(id: "sights", interests: ["sights"]),
    InterestGroup(id: "drinks", interests: ["drinks"]),
    InterestGroup(id: "shopping", interests: ["shopping"]),
  ]
  public static let surpriseInterests = ["food", "coffee", "culture", "sights", "outdoors"]
  public static let paces = ["easy", "balanced", "packed"]
  public static let maxDays = 15

  public let listID: String?
  public private(set) var fixedPlace: Bool
  public var city: String
  public var countries: [String]
  public var timing: Timing? = .days(3)
  public var pace = "balanced"
  public private(set) var interests: Set<String> = []
  public var stay: Stay?
  public var include: TripInclude?
  public private(set) var step: Step
  public private(set) var returnsToReview = false
  public private(set) var pickingEnd = false
  private var timingBeforeEdit: Timing?
  private var placeOpenedFrom: Step?

  public init(city: String, listID: String? = nil, countries: [String] = [], start: Date? = nil, include: TripInclude? = nil,
    calendar: Calendar = .current) {
    let place = city.trimmingCharacters(in: .whitespacesAndNewlines)
    self.city = place
    self.listID = listID
    self.include = listID == nil && !place.isEmpty ? include : nil
    self.countries = countries
    fixedPlace = !place.isEmpty
    step = place.isEmpty ? .place : .when
    if let start {
      let first = calendar.startOfDay(for: start)
      timing = .dates(start: first, end: calendar.date(byAdding: .day, value: 2, to: first) ?? first)
    }
  }

  public var steps: [Step] {
    (fixedPlace ? [] : [.place]) + [.when] + (canPlan ? [.likes] : []) + [.stay, .review]
  }

  public var position: Int { steps.firstIndex(of: step) ?? 0 }
  public var canPlan: Bool { !city.isEmpty }
  public var canSetUpMyself: Bool { listID == nil }
  public var canChangePlace: Bool { listID == nil }

  public var dayCount: Int? {
    switch timing {
    case let .dates(start, end): BlankTrip.dayCount(start: start, end: end)
    case let .days(count): count
    case nil: nil
    }
  }

  public var span: ClosedRange<PlanDay>? {
    guard case let .dates(start, end) = timing else { return nil }
    let first = PlanDay(start)
    return first...max(first, PlanDay(end))
  }

  public var startDate: Date? {
    if case let .dates(start, _) = timing { start } else { nil }
  }

  public var canContinue: Bool {
    switch step {
    case .place: !city.isEmpty || !countries.isEmpty
    case .when: dayCount.map { (1...Self.maxDays).contains($0) } ?? false
    case .likes, .stay: true
    case .review: false
    }
  }

  public struct PlanRequest: Sendable, Equatable {
    let city: String
    let timing: Timing?
    let pace: String
    let interests: [String]
    let stay: Stay?
    let listID: String?
    let include: TripInclude?
  }

  public var planRequest: PlanRequest {
    PlanRequest(city: city, timing: timing, pace: pace, interests: planInterests, stay: stay, listID: listID, include: include)
  }

  public struct BlankRequest: Sendable, Equatable {
    let plan: PlanRequest
    let countries: [String]
  }

  public var blankRequest: BlankRequest { BlankRequest(plan: planRequest, countries: countries) }

  public struct Submission<Form: Sendable & Equatable>: Sendable {
    private var form: Form?
    private var current = UUID().uuidString

    public init() {}

    public mutating func operationID(for form: Form) -> String {
      if form != self.form {
        self.form = form
        current = UUID().uuidString
      }
      return current
    }

    public mutating func finish() { form = nil }
  }

  public var planInterests: [String] {
    interests.isEmpty ? Self.surpriseInterests : Self.interestOptions.filter(interests.contains)
  }

  public mutating func chooseCity(_ name: String, country: String?) {
    let place = name.trimmingCharacters(in: .whitespacesAndNewlines)
    let known = country.map { [$0] } ?? []
    if place != city || (!known.isEmpty && !countries.isEmpty && Set(known) != Set(countries)) {
      stay = nil
      include = nil
    }
    city = place
    countries = known
  }

  public mutating func chooseCountries(_ codes: [String], keepingCity: Bool) {
    if !keepingCity, !fixedPlace {
      if !city.isEmpty || Set(codes) != Set(countries) { stay = nil }
      city = ""
      include = nil
    }
    countries = codes
  }

  public mutating func changePlace() {
    guard canChangePlace else { return }
    if step == .review { returnsToReview = true }
    placeOpenedFrom = step == .review ? nil : step
    fixedPlace = false
    step = .place
  }

  public func isOn(_ group: InterestGroup) -> Bool {
    group.interests.allSatisfy(interests.contains)
  }

  public mutating func toggle(_ group: InterestGroup) {
    if isOn(group) { interests.subtract(group.interests) }
    else { interests.formUnion(group.interests) }
  }

  @discardableResult public mutating func advance() -> Bool {
    guard canContinue else { return false }
    placeOpenedFrom = nil
    if returnsToReview {
      returnToReview()
      return true
    }
    guard let next = steps.dropFirst(position + 1).first else { return false }
    step = next
    return true
  }

  @discardableResult public mutating func decideStayLater() -> Bool {
    guard step == .stay else { return false }
    stay = nil
    return advance()
  }

  @discardableResult public mutating func revisit(_ target: Step) -> Bool {
    guard target != .review, let index = steps.firstIndex(of: target), index < position else { return false }
    returnsToReview = step == .review
    timingBeforeEdit = timing
    step = target
    return true
  }

  @discardableResult public mutating func goBack() -> Bool {
    if step == .place, let origin = placeOpenedFrom {
      placeOpenedFrom = nil
      step = origin
      return true
    }
    if returnsToReview {
      returnToReview()
      return true
    }
    guard position > 0 else { return false }
    step = steps[position - 1]
    return true
  }

  private mutating func returnToReview() {
    if !(dayCount.map { (1...Self.maxDays).contains($0) } ?? false) {
      timing = timingBeforeEdit
      pickingEnd = false
    }
    returnsToReview = false
    step = .review
  }

  public mutating func useFlexibleDays() {
    pickingEnd = false
    timing = .days(dayCount ?? 3)
  }

  public mutating func useSpecificDates() {
    guard startDate == nil else { return }
    pickingEnd = false
    timing = nil
  }

  public mutating func pickDay(_ day: Date, calendar: Calendar = .current) {
    let picked = calendar.startOfDay(for: day)
    if pickingEnd, let start = startDate, picked >= start {
      timing = .dates(start: start, end: Self.clampedEnd(start: start, end: picked, calendar: calendar))
      pickingEnd = false
    } else {
      timing = .dates(start: picked, end: picked)
      pickingEnd = true
    }
  }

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

  public static func country(of city: String, matches: [(label: String, locality: String, lat: Double?, lng: Double?)],
    savedNear near: (lat: Double, lng: Double)?, locale: String) -> String? {
    let found = matches.filter { $0.locality.compare(city, options: [.caseInsensitive, .diacriticInsensitive]) == .orderedSame }
      .compactMap { match in country(inLabel: match.label, locale: locale).map { (code: $0, lat: match.lat, lng: match.lng) } }
    if Set(found.map(\.code)).count == 1 { return found.first?.code }
    guard let near else { return nil }
    let saves = CLLocation(latitude: near.lat, longitude: near.lng)
    return found.compactMap { match -> (code: String, metres: Double)? in
      guard let lat = match.lat, let lng = match.lng else { return nil }
      return (match.code, CLLocation(latitude: lat, longitude: lng).distance(from: saves))
    }.filter { $0.metres < 100_000 }.min { $0.metres < $1.metres }?.code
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
