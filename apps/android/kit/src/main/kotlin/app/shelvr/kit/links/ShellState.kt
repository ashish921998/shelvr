package app.shelvr.kit.links

enum class HomeTab { MAP, LIBRARY, CALENDAR }

data class OverlayEntry(val id: Int, val link: AppLink)

data class ShellState(
    val tab: HomeTab = HomeTab.MAP,
    val stack: List<AppLink> = emptyList(),
    val overlays: List<OverlayEntry> = emptyList(),
    val billingFrom: Int? = null,
    val nextOverlay: Int = 0,
) {
    fun navigate(link: AppLink): ShellState = when (link.path) {
        listOf("map"), listOf("share"), listOf("plan-gate") -> showing(HomeTab.MAP)
        listOf("home") -> showing(HomeTab.LIBRARY)
        listOf("calendar") -> showing(HomeTab.CALENDAR)
        listOf("add") -> if (overlay == link) this else showing(HomeTab.LIBRARY).open(link)
        listOf("paywall"), listOf("photo") -> open(link)
        listOf("sign-in") -> this
        else -> showing(tab, listOf(link))
    }

    fun open(link: AppLink): ShellState = when {
        link.path == listOf("paywall") -> if (billing) this else copy(billingFrom = nextOverlay)
        isOverlay(link) -> if (overlay == link) this else copy(overlays = overlays + OverlayEntry(nextOverlay, link), nextOverlay = nextOverlay + 1)
        else -> showing(tab, stack + link, overlays)
    }

    fun back(): ShellState = when {
        billing -> closeBilling()
        overlays.isNotEmpty() -> copy(overlays = overlays.dropLast(1))
        stack.isNotEmpty() -> copy(stack = stack.dropLast(1))
        tab != HomeTab.MAP -> copy(tab = HomeTab.MAP)
        else -> this
    }

    fun leave(depth: Int, link: AppLink): ShellState =
        if (stack.size == depth + 1 && stack.last() == link) copy(stack = stack.dropLast(1)) else this

    fun close(id: Int): ShellState = if (overlays.any { it.id == id }) copy(overlays = overlays.filterNot { it.id == id }) else this

    fun closeBilling(): ShellState = copy(billingFrom = null)

    fun select(next: HomeTab): ShellState = copy(tab = next)

    fun goOut(mapCity: String?): AppLink {
        val city = mapCity?.takeIf { tab == HomeTab.MAP && it.isNotEmpty() }
        return AppLink(listOf("go-out"), listOfNotNull(city?.let { QueryItem("city", it) }))
    }

    val routes: List<String> get() = stack.map { it.route }

    val overlay: AppLink? get() = overlays.lastOrNull()?.link

    val billing: Boolean get() = billingFrom != null

    val shownOverlays: List<OverlayEntry> get() = billingFrom?.let { from -> overlays.filter { it.id < from } } ?: overlays

    fun keepsScreens(link: AppLink, next: ShellState): Boolean =
        (isOverlay(link) || link.path == listOf("paywall")) && next.stack == stack && next.tab == tab

    private fun showing(next: HomeTab, screens: List<AppLink> = emptyList(), kept: List<OverlayEntry> = emptyList()): ShellState {
        val last = screens.lastOrNull()
        val home = last != null && last.query.isEmpty() && (last.path == listOf("map") || last.path == listOf("home"))
        return when {
            home -> copy(tab = if (last?.path == listOf("map")) HomeTab.MAP else HomeTab.LIBRARY, stack = emptyList(), overlays = kept)
            else -> copy(tab = next, stack = screens, overlays = kept)
        }
    }

    companion object {
        fun isOverlay(link: AppLink): Boolean = link.path.firstOrNull() in OVERLAYS

        private val OVERLAYS = setOf("add", "photo")

        fun restore(tab: String?, routes: List<String>?, overlays: List<String>? = null, billingFrom: Int? = null): ShellState {
            val entries = overlays.orEmpty().mapNotNull { saved ->
                val id = saved.substringBefore('\t').toIntOrNull() ?: return@mapNotNull null
                AppLink.parse(saved.substringAfter('\t'))?.let { OverlayEntry(id, it) }
            }
            return ShellState(
                HomeTab.entries.firstOrNull { it.name == tab } ?: HomeTab.MAP,
                routes.orEmpty().mapNotNull { AppLink.parse(it) },
                entries,
                billingFrom,
                maxOf((entries.maxOfOrNull { it.id } ?: -1) + 1, billingFrom ?: 0),
            )
        }
    }

    val savedOverlays: List<String> get() = overlays.map { "${it.id}\t${it.link.route}" }
}
