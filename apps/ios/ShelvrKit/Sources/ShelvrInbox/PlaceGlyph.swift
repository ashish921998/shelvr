public enum PlaceGlyph {
  public static let categories = [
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

  public static let cuisines = [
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

  public static func emoji(category: String?, cuisine: String?, nameIcon: @autoclosure () -> String? = nil) -> String? {
    if category == nil || ["Restaurant", "Cafe", "Bakery", "Nightlife"].contains(category ?? "") {
      if let cuisine, let emoji = cuisines[cuisine] { return emoji }
      if let icon = nameIcon() { return icon }
    }
    return category.flatMap { categories[$0] }
  }
}
