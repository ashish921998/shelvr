import Foundation
import ShelvrInbox

extension MapPlace {
  static let categories = PlaceGlyph.categories

  static let kindEmoji: [PlaceKind: String] = [
    .food: "🍽️",
    .coffee: "☕",
    .dessert: "🍰",
    .drinks: "🍸",
    .dateNight: "💕",
    .activities: "🎟️",
    .shopping: "🛍️",
    .stay: "🛏️",
  ]

  private static let cuisines = PlaceGlyph.cuisines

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
    PlaceGlyph.emoji(category: category, cuisine: cuisine, nameIcon: Self.cuisineIcon(named: name))
      ?? preferredPinKind.flatMap { Self.kindEmoji[$0] }
  }

  static func stopIcon(_ key: String) -> String? {
    categories[key] ?? cuisines[key]
  }

  static func cuisineIcon(named name: String) -> String? {
    let padded = " " + PlaceIdentity.words(name).joined(separator: " ") + " "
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
