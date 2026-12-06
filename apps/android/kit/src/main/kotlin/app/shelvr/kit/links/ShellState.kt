package app.shelvr.kit.links

enum class HomeTab { MAP, LIBRARY }

data class ShellState(val tab: HomeTab = HomeTab.MAP, val stack: List<AppLink> = emptyList()) {
    fun navigate(link: AppLink): ShellState = when (link.path) {
        listOf("map"), listOf("share"), listOf("plan-gate") -> ShellState(HomeTab.MAP)
        listOf("home"), listOf("add") -> ShellState(HomeTab.LIBRARY)
        listOf("sign-in") -> this
        else -> withStack(listOf(link))
    }

    fun open(link: AppLink): ShellState = withStack(stack + link)

    fun back(): ShellState = when {
        stack.isNotEmpty() -> copy(stack = stack.dropLast(1))
        tab != HomeTab.MAP -> copy(tab = HomeTab.MAP)
        else -> this
    }

    fun select(next: HomeTab): ShellState = copy(tab = next)

    fun goOut(mapCity: String?): AppLink {
        val city = mapCity?.takeIf { tab == HomeTab.MAP && it.isNotEmpty() }
        return AppLink(listOf("go-out"), listOfNotNull(city?.let { QueryItem("city", it) }))
    }

    val routes: List<String> get() = stack.map { it.route }

    private fun withStack(next: List<AppLink>): ShellState {
        val last = next.lastOrNull()
        return if (last != null && last.query.isEmpty() && (last.path == listOf("map") || last.path == listOf("home"))) {
            ShellState(if (last.path == listOf("map")) HomeTab.MAP else HomeTab.LIBRARY)
        } else {
            copy(stack = next)
        }
    }

    companion object {
        fun restore(tab: String?, routes: List<String>?): ShellState = ShellState(
            HomeTab.entries.firstOrNull { it.name == tab } ?: HomeTab.MAP,
            routes.orEmpty().mapNotNull { AppLink.parse(it) },
        )
    }
}
