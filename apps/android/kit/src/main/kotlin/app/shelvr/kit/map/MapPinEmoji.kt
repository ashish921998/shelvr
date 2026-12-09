package app.shelvr.kit.map

object MapPinEmoji {
    private val categories = mapOf(
        "Restaurant" to "🍽️",
        "FoodMarket" to "🛒",
        "Cafe" to "☕",
        "Bakery" to "🥐",
        "Nightlife" to "🍸",
        "Brewery" to "🍺",
        "Winery" to "🍷",
        "Distillery" to "🥃",
        "Museum" to "🏛️",
        "Landmark" to "📸",
        "NationalMonument" to "🏛️",
        "Castle" to "🏰",
        "Fortress" to "🏰",
        "Park" to "🌳",
        "NationalPark" to "🏞️",
        "Hiking" to "🥾",
        "Beach" to "🏖️",
        "Theater" to "🎭",
        "MovieTheater" to "🎬",
        "MusicVenue" to "🎵",
        "Stadium" to "🏟️",
        "Zoo" to "🦁",
        "Aquarium" to "🐠",
        "Planetarium" to "🔭",
        "Spa" to "💆",
        "FitnessCenter" to "🏋️",
        "AmusementPark" to "🎢",
        "Bowling" to "🎳",
        "GoKart" to "🏎️",
        "MiniGolf" to "⛳",
        "RockClimbing" to "🧗",
        "Skating" to "⛸️",
        "Store" to "🛍️",
        "Hotel" to "🛏️",
    )

    private val kindEmoji = mapOf(
        PlaceKind.FOOD to "🍽️",
        PlaceKind.COFFEE to "☕",
        PlaceKind.DESSERT to "🍰",
        PlaceKind.DRINKS to "🍸",
        PlaceKind.DATE_NIGHT to "💕",
        PlaceKind.ACTIVITIES to "🎟️",
        PlaceKind.SHOPPING to "🛍️",
        PlaceKind.STAY to "🛏️",
    )

    private val cuisines = mapOf(
        "burger" to "🍔",
        "pizza" to "🍕",
        "tacos" to "🌮",
        "sushi" to "🍣",
        "noodles" to "🍜",
        "dumplings" to "🥟",
        "bbq" to "🍖",
        "steak" to "🥩",
        "seafood" to "🦞",
        "curry" to "🍛",
        "pasta" to "🍝",
        "donuts" to "🍩",
        "ice cream" to "🍨",
        "bakery" to "🥐",
        "bagels" to "🥯",
        "dessert" to "🍰",
        "coffee" to "☕",
        "tea" to "🍵",
        "beer" to "🍺",
        "wine" to "🍷",
        "cocktails" to "🍸",
        "brunch" to "🥞",
        "sandwiches" to "🥪",
        "salad" to "🥗",
        "chicken" to "🍗",
    )

    private val names = listOf(
        listOf("burger", "burgers", "smash") to "burger",
        listOf("pizza", "pizzas", "pizzeria") to "pizza",
        listOf("taco", "tacos", "taqueria", "cantina") to "tacos",
        listOf("sushi", "omakase", "izakaya") to "sushi",
        listOf("ramen", "noodle", "noodles", "pho", "udon") to "noodles",
        listOf("dumpling", "dumplings", "dim sum", "bao") to "dumplings",
        listOf("bbq", "barbecue", "smokehouse") to "bbq",
        listOf("steakhouse", "steak") to "steak",
        listOf("seafood", "oyster", "oysters", "crab", "lobster") to "seafood",
        listOf("curry", "tandoori", "masala") to "curry",
        listOf("pasta", "trattoria", "osteria") to "pasta",
        listOf("donut", "donuts", "doughnut", "doughnuts") to "donuts",
        listOf("ice cream", "ice creams", "gelato", "gelateria", "creamery") to "ice cream",
        listOf("bakery", "boulangerie", "patisserie", "croissant") to "bakery",
        listOf("bagel", "bagels") to "bagels",
        listOf("cake", "cakes", "dessert", "desserts", "sweets") to "dessert",
        listOf("coffee", "espresso", "cafe", "roaster", "roasters") to "coffee",
        listOf("tea", "matcha", "boba") to "tea",
        listOf("brewery", "brewing", "taproom", "beer", "pub") to "beer",
        listOf("wine", "vino", "enoteca") to "wine",
        listOf("cocktail", "cocktails", "speakeasy") to "cocktails",
        listOf("brunch", "breakfast", "diner", "pancake", "pancakes") to "brunch",
        listOf("sandwich", "sandwiches", "deli") to "sandwiches",
        listOf("salad", "poke") to "salad",
        listOf("chicken", "wings") to "chicken",
    )

    private val pinKindOrder = listOf(
        PlaceKind.COFFEE, PlaceKind.DESSERT, PlaceKind.DRINKS, PlaceKind.FOOD,
        PlaceKind.STAY, PlaceKind.SHOPPING, PlaceKind.ACTIVITIES,
    )

    private val nameCategories = setOf("Restaurant", "Cafe", "Bakery", "Nightlife")

    fun preferredKind(place: MapPlace): PlaceKind? = pinKindOrder.firstOrNull { it in place.kinds }

    fun primaryKind(place: MapPlace): PlaceKind? =
        preferredKind(place) ?: PlaceKind.DATE_NIGHT.takeIf { it in place.kinds }

    fun of(place: MapPlace): String? {
        val category = place.category
        if (category == null || category in nameCategories) {
            place.cuisine?.let { cuisines[it] }?.let { return it }
            val padded = " " + Text.words(place.name).joinToString(" ") + " "
            var first: Pair<Int, String>? = null
            for ((words, cuisine) in names) {
                for (word in words) {
                    val at = padded.indexOf(" $word ")
                    if (at >= 0 && (first == null || at < first.first)) first = at to cuisine
                }
            }
            first?.let { return cuisines[it.second] }
        }
        category?.let { categories[it] }?.let { return it }
        return preferredKind(place)?.let { kindEmoji[it] }
    }
}
