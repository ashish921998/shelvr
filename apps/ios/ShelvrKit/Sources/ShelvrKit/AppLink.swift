import Foundation

public struct AppLink: Hashable, Sendable {
  public let path: [String]
  public let query: [URLQueryItem]
  public let fragment: String?

  public init?(_ input: String, onboarded: Bool? = nil) {
    guard let url = URLComponents(string: input),
      url.user == nil, url.password == nil, url.port == nil
    else { return nil }

    var parts = url.percentEncodedPath.split(separator: "/").map(String.init)
    let scheme = url.scheme?.lowercased()
    let web = scheme == "https"
    switch scheme {
    case "https":
      guard ["tryshelvr.app", "shelvr-web.vercel.app"].contains(url.host?.lowercased() ?? "")
      else { return nil }
    case "shelvr", "shelvr-preview", "shelvr-dev":
      if let host = url.percentEncodedHost, !host.isEmpty { parts.insert(host, at: 0) }
    case nil:
      guard input.hasPrefix("/"), !input.hasPrefix("//") else { return nil }
    default:
      return nil
    }

    let decoded = parts.compactMap { $0.removingPercentEncoding }
    guard decoded.count == parts.count else { return nil }
    var route = decoded[...]
    if route.first == "(app)" { route = route.dropFirst() }
    if route.first == "(tabs)" { route = route.dropFirst() }

    var keepParameters = true
    let retired = ["(spaces)", "(search)", "spaces", "search", "space", "digest",
      "new-space", "manage-spaces", "camera", "trip", "plan", "save-with-siri"]
    if let first = route.first, retired.contains(first.lowercased()) {
      path = ["home"]
      keepParameters = false
    } else if route.isEmpty {
      path = ["map"]
    } else if route.count == 1, let first = route.first,
      ["(map)", "(home)", "(passport)", "(trips)"].contains(first)
    {
      path = [String(first.dropFirst().dropLast())]
    } else if route.elementsEqual(["auth", "callback"]) {
      path = ["sign-in"]
      keepParameters = false
    } else if !web, url.host == "expo-sharing" {
      path = [onboarded == false ? "onboarding" : "share"]
      keepParameters = false
    } else if route.count == 2, let token = route.last,
      route.first == "l" || (web && route.first == "passport")
    {
      path = [route.first == "l" ? "list-invite" : "passport-invite", token]
      keepParameters = false
    } else {
      path = Array(route)
    }
    query = keepParameters ? url.queryItems ?? [] : []
    fragment = keepParameters ? url.fragment : nil
  }
}

extension AppLink {
  init(path: [String], query: [URLQueryItem]) {
    self.path = path
    self.query = query
    fragment = nil
  }

  public var plansOperation: String? {
    path == ["plans"] ? query.first { $0.name == "operation" }?.value : nil
  }

  public static let librarySearch = AppLink(path: ["library-search"], query: [])

  public static func item(_ id: String, from: String? = nil) -> AppLink {
    AppLink(path: ["item", id], query: from.map { [URLQueryItem(name: "from", value: $0)] } ?? [])
  }

  public static func editPlaces(_ id: String, finding place: String? = nil) -> AppLink {
    AppLink(path: ["edit-save-places"], query: [URLQueryItem(name: "itemId", value: id)]
      + (place.map { [URLQueryItem(name: "place", value: $0)] } ?? []))
  }

  public static func city(_ name: String) -> AppLink {
    AppLink(path: ["city", name], query: [])
  }

  public static func datePlan(city: String, date: PlanDay? = nil) -> AppLink {
    plan(.evening(date), city: city)
  }

  public static func goOut(city: String? = nil, date: PlanDay? = nil, listID: String? = nil) -> AppLink {
    let location = city.map { [URLQueryItem(name: "city", value: $0)] } ?? []
    let list = listID.map { [URLQueryItem(name: "listId", value: $0)] } ?? []
    return AppLink(path: ["go-out"], query: location + dateItem(date) + list)
  }

  public static func goOutRoute(from place: MapPlace) -> String? {
    guard let city = place.city, !city.isEmpty, let include = TripInclude(place: place) else { return nil }
    var route = URLComponents()
    route.path = "/go-out"
    route.queryItems = goOut(city: city).query + DateStart(place: place).queryItems + includeItem(include)
    return route.string
  }

  public static func calendar(_ day: PlanDay? = nil, city: String? = nil) -> AppLink {
    AppLink(path: ["calendar"], query: (city.map { [URLQueryItem(name: "city", value: $0)] } ?? []) + dateItem(day))
  }

  public static func savedDate(_ plan: SavedDatePlan) -> AppLink {
    AppLink(path: ["date-plan"], query: [URLQueryItem(name: "city", value: plan.city), URLQueryItem(name: "date", value: plan.date),
      URLQueryItem(name: "saved", value: plan._id)] + (plan.listId.map { [URLQueryItem(name: "listId", value: $0)] } ?? []))
  }

  public enum PlanStart: Hashable, Sendable {
    case goOut(PlanDay?)
    case evening(PlanDay?)
    case trip(PlanDay?)
  }

  public static func plan(_ start: PlanStart, city: String, listID: String? = nil, first: DateStart? = nil,
    include: TripInclude? = nil) -> AppLink {
    let query = [URLQueryItem(name: "city", value: city)]
    let list = listID.map { [URLQueryItem(name: "listId", value: $0)] } ?? []
    switch start {
    case .goOut(let day): return goOut(city: city, date: day, listID: listID)
    case .evening(let day): return AppLink(path: ["date-plan"], query: query + dateItem(day) + list + (first?.queryItems ?? []))
    case .trip(let day): return AppLink(path: ["new-trip"], query: query + dateItem(day) + list + includeItem(listID == nil ? include : nil))
    }
  }

  private static func includeItem(_ include: TripInclude?) -> [URLQueryItem] {
    include?.queryItems ?? []
  }

  private static func dateItem(_ date: PlanDay?) -> [URLQueryItem] {
    date.map { [URLQueryItem(name: "date", value: $0.key)] } ?? []
  }
}
