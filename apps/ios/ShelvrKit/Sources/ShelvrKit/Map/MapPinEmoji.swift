import Foundation

extension MapPlace {
  private static let categories = [
    "Restaurant": "🍽️",
    "FoodMarket": "🛒",
    "Cafe": "☕",
    "Bakery": "🥐",
    "Nightlife": "🍸",
    "Brewery": "🍺",
    "Winery": "🍷",
    "Distillery": "🥃",
    "Museum": "🏛️",
    "Landmark": "📸",
    "NationalMonument": "🏛️",
    "Castle": "🏰",
    "Fortress": "🏰",
    "Park": "🌳",
    "NationalPark": "🏞️",
    "Hiking": "🥾",
    "Beach": "🏖️",
    "Theater": "🎭",
    "MovieTheater": "🎬",
    "MusicVenue": "🎵",
    "Stadium": "🏟️",
    "Zoo": "🦁",
    "Aquarium": "🐠",
    "Planetarium": "🔭",
    "Spa": "💆",
    "FitnessCenter": "🏋️",
    "AmusementPark": "🎢",
    "Bowling": "🎳",
    "GoKart": "🏎️",
    "MiniGolf": "⛳",
    "RockClimbing": "🧗",
    "Skating": "⛸️",
    "Store": "🛍️",
    "Hotel": "🛏️",
  ]

  private static let kindEmoji: [PlaceKind: String] = [
    .food: "🍽️",
    .coffee: "☕",
    .dessert: "🍰",
    .drinks: "🍸",
    .dateNight: "💕",
    .activities: "🎟️",
    .shopping: "🛍️",
    .stay: "🛏️",
  ]

  private static let cuisines = [
    "burger": "🍔",
    "pizza": "🍕",
    "tacos": "🌮",
    "sushi": "🍣",
    "noodles": "🍜",
    "dumplings": "🥟",
    "bbq": "🍖",
    "steak": "🥩",
    "seafood": "🦞",
    "curry": "🍛",
    "pasta": "🍝",
    "donuts": "🍩",
    "ice cream": "🍨",
    "bakery": "🥐",
    "bagels": "🥯",
    "dessert": "🍰",
    "coffee": "☕",
    "tea": "🍵",
    "beer": "🍺",
    "wine": "🍷",
    "cocktails": "🍸",
    "brunch": "🥞",
    "sandwiches": "🥪",
    "salad": "🥗",
    "chicken": "🍗",
  ]

  private static let names: [([String], String)] = [
    (["burger", "burgers", "smash"], "burger"),
    (["pizza", "pizzas", "pizzeria"], "pizza"),
    (["taco", "tacos", "taqueria", "cantina"], "tacos"),
    (["sushi", "omakase", "izakaya"], "sushi"),
    (["ramen", "noodle", "noodles", "pho", "udon"], "noodles"),
    (["dumpling", "dumplings", "dim sum", "bao"], "dumplings"),
    (["bbq", "barbecue", "smokehouse"], "bbq"),
    (["steakhouse", "steak"], "steak"),
    (["seafood", "oyster", "oysters", "crab", "lobster"], "seafood"),
    (["curry", "tandoori", "masala"], "curry"),
    (["pasta", "trattoria", "osteria"], "pasta"),
    (["donut", "donuts", "doughnut", "doughnuts"], "donuts"),
    (["ice cream", "ice creams", "gelato", "gelateria", "creamery"], "ice cream"),
    (["bakery", "boulangerie", "patisserie", "croissant"], "bakery"),
    (["bagel", "bagels"], "bagels"),
    (["cake", "cakes", "dessert", "desserts", "sweets"], "dessert"),
    (["coffee", "espresso", "cafe", "roaster", "roasters"], "coffee"),
    (["tea", "matcha", "boba"], "tea"),
    (["brewery", "brewing", "taproom", "beer", "pub"], "beer"),
    (["wine", "vino", "enoteca"], "wine"),
    (["cocktail", "cocktails", "speakeasy"], "cocktails"),
    (["brunch", "breakfast", "diner", "pancake", "pancakes"], "brunch"),
    (["sandwich", "sandwiches", "deli"], "sandwiches"),
    (["salad", "poke"], "salad"),
    (["chicken", "wings"], "chicken"),
  ]

  private static let pinKindOrder: [PlaceKind] = [.coffee, .dessert, .drinks, .food, .stay, .shopping, .activities]

  public var preferredPinKind: PlaceKind? {
    Self.pinKindOrder.first(where: kinds.contains)
  }

  public var emoji: String? {
    let categoryEmoji = category.flatMap { Self.categories[$0] }
    if category == nil || ["Restaurant", "Cafe", "Bakery", "Nightlife"].contains(category ?? "") {
      if let cuisine, let emoji = Self.cuisines[cuisine] { return emoji }
      if let icon = Self.cuisineIcon(named: name) { return icon }
    }
    if let categoryEmoji { return categoryEmoji }
    return preferredPinKind.flatMap { Self.kindEmoji[$0] }
  }

  public static func icon(name: String, category: String?) -> String {
    if category == nil || ["Restaurant", "Cafe", "Bakery", "Nightlife"].contains(category ?? ""),
      let icon = cuisineIcon(named: name) { return icon }
    return category.flatMap { categories[$0] } ?? "📍"
  }

  public static func spot(itemID: String, _ pin: EditablePlace) -> MapPlace? {
    guard let lat = pin.lat, let lng = pin.lng else { return nil }
    return MapPlace(source: .saved(itemID: itemID), name: pin.name, lat: lat, lng: lng, appleId: pin.appleId,
      city: pin.city, category: pin.category, cuisine: nil, kinds: [kind(category: pin.category)])
  }

  public static func kind(category: String?) -> PlaceKind {
    switch category {
    case "Cafe": .coffee
    case "Bakery": .dessert
    case "Nightlife", "Brewery", "Winery", "Distillery": .drinks
    case "Hotel": .stay
    case "Store": .shopping
    case "Restaurant", "FoodMarket", nil: .food
    default: .activities
    }
  }

  static func stopIcon(_ key: String) -> String? {
    categories[key] ?? cuisines[key]
  }

  static func cuisineIcon(named name: String) -> String? {
    let padded = " " + Self.words(name).joined(separator: " ") + " "
    var first: (String.Index, String)?
    for (words, cuisine) in Self.names {
      for word in words {
        if let at = padded.range(of: " " + word + " ")?.lowerBound,
          first.map({ at < $0.0 }) ?? true {
          first = (at, cuisine)
        }
      }
    }
    if let first { return Self.cuisines[first.1] }
    return nil
  }
}
