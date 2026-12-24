import Foundation

public enum PlanRoutes {
  public static func listID(_ link: AppLink) -> String? {
    guard let value = link.query.first(where: { $0.name == "listId" })?.value, !value.isEmpty else { return nil }
    return value
  }

  public static func savedDateID(_ link: AppLink) -> String? {
    guard link.path == ["date-plan"], let value = link.query.first(where: { $0.name == "saved" })?.value, !value.isEmpty else { return nil }
    return value
  }

  public enum Destination: Equatable, Sendable {
    case trip(city: String, listID: String?, start: PlanDay?)
    case date(city: String, listID: String?, day: PlanDay?)
    case goOut(city: String, listID: String?, day: PlanDay?)
    case listCities(id: String, start: AppLink.PlanStart)
    case dateCities(PlanDay?)
    case goOutCities(PlanDay?)
  }

  public enum ListCities: Equatable, Sendable {
    case gone
    case empty
    case available([String])

    public init(_ list: SharedListDetail?) {
      guard let list else { self = .gone; return }
      var populated = Set(list.places.map { PassportSection.cityKey($0.city) })
      populated.remove("")
      let choices = list.cities.filter { populated.contains(PassportSection.cityKey($0)) }
      self = choices.isEmpty ? .empty : .available(choices)
    }
  }

  public static func destination(_ link: AppLink) -> Destination? {
    let city = link.query.first { $0.name == "city" }?.value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let day = link.query.first { $0.name == "date" }?.value.flatMap(PlanDay.init)
    let list = listID(link)
    switch link.path {
    case ["new-trip"]:
      if city.isEmpty, let list { return .listCities(id: list, start: .trip(day)) }
      return .trip(city: city, listID: list, start: day)
    case ["go-out"]:
      if !city.isEmpty { return .goOut(city: city, listID: list, day: day) }
      if let list { return .listCities(id: list, start: .goOut(day)) }
      return .goOutCities(day)
    case ["date-plan"]:
      if !city.isEmpty { return .date(city: city, listID: list, day: day) }
      if let list { return .listCities(id: list, start: .evening(day)) }
      return .dateCities(day)
    default: return nil
    }
  }

  public static func tripInclude(_ link: AppLink) -> TripInclude? {
    guard link.path == ["new-trip"] || link.path == ["go-out"], listID(link) == nil,
      let item = link.query.first(where: { $0.name == "includeItem" })?.value,
      let name = link.query.first(where: { $0.name == "includeName" })?.value else { return nil }
    func number(_ key: String) -> Double? { link.query.first { $0.name == key }?.value.flatMap(Double.init) }
    return TripInclude(itemID: item, name: name, lat: number("includeLat"), lng: number("includeLng"))
  }

  public static func firstSpot(_ link: AppLink) -> DateStart? {
    guard link.path == ["date-plan"] || link.path == ["go-out"] else { return nil }
    func value(_ name: String) -> String? { link.query.first { $0.name == name }?.value }
    guard let name = value("first")?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty,
      let lat = value("firstLat").flatMap(Double.init), let lng = value("firstLng").flatMap(Double.init),
      (-90...90).contains(lat), (-180...180).contains(lng) else { return nil }
    return DateStart(name: name, lat: lat, lng: lng, appleId: value("firstApple").flatMap { $0.isEmpty ? nil : $0 })
  }

  public static func pathAfterSave(_ path: [AppLink], reveal: AppLink) -> [AppLink] {
    planBeneathAddSpots(path).map { Array(path.prefix($0 + 1)) + [reveal] } ?? [reveal]
  }

  public static func pathAfterPlaceSave(_ path: [AppLink], otherwise: AppLink) -> [AppLink] {
    planBeneathAddSpots(path).map { Array(path.prefix($0 + 1)) } ?? [otherwise]
  }

  static let addSpotsMarker = URLQueryItem(name: "via", value: "add-spots")

  public static func fromAddSpots(_ route: String) -> AppLink? {
    AppLink(route + "?\(addSpotsMarker.name)=\(addSpotsMarker.value ?? "")")
  }

  static func planBeneathAddSpots(_ path: [AppLink]) -> Int? {
    guard let addSpots = path.lastIndex(where: { $0.query.contains(addSpotsMarker) }),
      addSpots > 0, path[addSpots - 1].path == ["date-plan"] else { return nil }
    return addSpots - 1
  }

  public static func revealReturnsToPlan(_ path: [AppLink]) -> Bool {
    path.dropLast().last?.path == ["date-plan"]
  }

  public static func needsLoadedPlan(_ link: AppLink) -> Bool {
    !allowedWithoutPersonalAccess(link)
  }

  public static func proPlacement(_ link: AppLink) -> String? {
    switch link.path {
    case ["edit-save-places"]: "edit_places"
    case ["date-plan"] where listID(link) == nil && savedDateID(link) == nil: "make_plan"
    case ["new-trip"] where listID(link) == nil: "plan_trip"
    default: nil
    }
  }

  public static func allowedWithoutPersonalAccess(_ link: AppLink) -> Bool {
    switch link.path.first {
    case "add-trip-stop", "shared-trip-links", "profile", "settings", "support", "paywall", "list-invite",
      "passport-invite", "shared-lists", "shared-list", "collections", "trip-plan":
      true
    case "date-plan", "go-out", "new-trip", "add-list-place":
      listID(link) != nil
    default: false
    }
  }
}
