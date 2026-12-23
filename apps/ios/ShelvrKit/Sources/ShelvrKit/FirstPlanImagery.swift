import Foundation

extension FirstPlan {
  public var coverImages: [String] {
    let destination = "library-city-" + city
    if trip { return [destination, "plan-" + (focus ?? .sights).rawValue] }
    return ["plan-" + (style ?? .coffee).rawValue, destination]
  }
}

extension FirstPlan.Stop {
  public var kind: PlaceKind {
    switch label {
    case "hybrid.stop", "trip.slotWalk", "onboarding.sceneMorning", "onboarding.sceneAfternoon": .activities
    case "trip.slotDrinks": .drinks
    case "trip.slotDessert": .dessert
    case "trip.slotCoffee": .coffee
    default: .food
    }
  }

  public func icon(in city: FirstPlan.City?) -> String {
    if label == "hybrid.stop" { return "📍" }
    if let key = city?.icons?[name], let icon = MapPlace.stopIcon(key) { return icon }
    if kind != .activities, let cuisine = MapPlace.cuisineIcon(named: name) { return cuisine }
    let key = switch label {
    case "trip.slotWalk": "Park"
    case "trip.slotDrinks": "cocktails"
    case "trip.slotDessert": "dessert"
    case "trip.slotCoffee": "coffee"
    case "trip.slotBrunch": "brunch"
    case "onboarding.sceneMorning", "onboarding.sceneAfternoon": "Landmark"
    default: "Restaurant"
    }
    return MapPlace.stopIcon(key) ?? "📍"
  }
}
