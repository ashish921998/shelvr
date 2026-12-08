package app.shelvr.kit.links

enum class HomeTab { MAP, LIBRARY }

data class ShellState(val tab: HomeTab = HomeTab.MAP, val stack: List<AppLink> = emptyList()) {
    fun navigate(link: AppLink): ShellState = when (link.path) {
        listOf("map"), listOf("share"), listOf("plan-gate") -> ShellState(HomeTab.MAP)
        listOf("home") -> ShellState(HomeTab.LIBRARY)
        listOf("add") -> if (overlay == link) this else ShellState(HomeTab.LIBRARY, listOf(link))
        listOf("paywall"), listOf("photo") -> open(link)
        listOf("sign-in") -> this
        else -> withStack(listOf(link))
    }

    fun open(link: AppLink): ShellState = if (overlay == link) this else withStack(stack + link)

    fun back(): ShellState = when {
        stack.isNotEmpty() -> copy(stack = stack.dropLast(1))
        tab != HomeTab.MAP -> copy(tab = HomeTab.MAP)
        else -> this
    }

    fun close(index: Int, link: AppLink): ShellState =
        if (index >= stack.size - overlays.size && stack.getOrNull(index) == link) {
            copy(stack = stack.toMutableList().apply { removeAt(index) })
        } else {
            this
        }

    fun select(next: HomeTab): ShellState = copy(tab = next)

    fun goOut(mapCity: String?): AppLink {
        val city = mapCity?.takeIf { tab == HomeTab.MAP && it.isNotEmpty() }
        return AppLink(listOf("go-out"), listOfNotNull(city?.let { QueryItem("city", it) }))
    }

    val routes: List<String> get() = stack.map { it.route }

    val overlays: List<AppLink> get() = stack.takeLastWhile { isOverlay(it) }

    val overlay: AppLink? get() = overlays.lastOrNull()

    fun keepsScreens(link: AppLink, next: ShellState): Boolean = isOverlay(link) && next.stack.take(stack.size) == stack

    private fun withStack(next: List<AppLink>): ShellState {
        val last = next.lastOrNull()
        return if (last != null && last.query.isEmpty() && (last.path == listOf("map") || last.path == listOf("home"))) {
            ShellState(if (last.path == listOf("map")) HomeTab.MAP else HomeTab.LIBRARY)
        } else {
            copy(stack = next)
        }
    }

    companion object {
        fun isOverlay(link: AppLink): Boolean = link.path.firstOrNull() in OVERLAYS

        private val OVERLAYS = setOf("add", "paywall", "photo")

        fun restore(tab: String?, routes: List<String>?): ShellState = ShellState(
            HomeTab.entries.firstOrNull { it.name == tab } ?: HomeTab.MAP,
            routes.orEmpty().mapNotNull { AppLink.parse(it) },
        )
    }
}
