package app.shelvr.kit.library

data class LibraryFeed(
    val pages: List<LibraryPage> = emptyList(),
    val requested: Int = 1,
    val failures: Set<Int> = emptySet(),
    val attempt: Int = 0,
) {
    data class Load(val index: Int, val cursor: String?, val attempt: Int)

    val subscriptions: List<String?>
        get() {
            val cursors = mutableListOf<String?>(null)
            for (page in pages.take(requested - 1)) {
                if (page.isDone) break
                cursors += page.continueCursor
            }
            return cursors
        }

    val loads: List<Load> get() = subscriptions.mapIndexed { index, cursor -> Load(index, cursor, attempt) }

    val rows: List<LibrarySave>
        get() {
            val seen = HashSet<String>()
            return pages.flatMap { it.page }.filter { seen.add(it.id) }
        }

    val loading: Boolean get() = pages.isEmpty() && failures.isEmpty()

    val failed: Boolean get() = failures.isNotEmpty()

    val hasMore: Boolean get() = pages.lastOrNull()?.isDone == false

    val canLoadMore: Boolean get() = hasMore && failures.isEmpty()

    private fun current(index: Int, cursor: String?): Boolean = subscriptions.let { index in it.indices && it[index] == cursor }

    fun receive(index: Int, cursor: String?, page: LibraryPage): LibraryFeed {
        if (!current(index, cursor) || index > pages.size) return this
        val kept = failures - index
        if (index == pages.size) return copy(pages = pages + page, failures = kept)
        val replaced = pages[index].continueCursor != page.continueCursor || page.isDone
        val next = (if (replaced) pages.take(index + 1) else pages).toMutableList().also { it[index] = page }
        return copy(pages = next, failures = if (replaced) kept.filter { it <= index }.toSet() else kept)
    }

    fun fail(index: Int, cursor: String?): LibraryFeed =
        if (current(index, cursor)) copy(failures = failures + index) else this

    fun loadMore(): LibraryFeed = if (canLoadMore) copy(requested = pages.size + 1) else this

    fun retry(): LibraryFeed = copy(failures = emptySet(), attempt = attempt + 1)
}

object UnplacedWatch {
    data class Outcome(val id: String, val status: String, val needsReview: Boolean)

    fun outcomes(rows: List<LibrarySave>): List<Outcome> =
        rows.map { Outcome(it.id, it.status, it.type == "link" && it.needsReview) }

    fun finished(previous: List<Outcome>, current: List<Outcome>): String? {
        val reading = previous.filter { it.status == "processing" }.map { it.id }.toSet()
        return current.firstOrNull { it.needsReview && it.id in reading }?.id
    }
}

sealed interface LibrarySearch {
    data object Loading : LibrarySearch

    data class Items(val term: String, val rows: List<LibrarySave>) : LibrarySearch

    data class Failure(val term: String) : LibrarySearch

    sealed interface Display {
        data object Loading : Display

        data class Items(val rows: List<LibrarySave>) : Display

        data object Failure : Display
    }

    fun display(query: String): Display = when {
        this is Items && term == query -> Display.Items(rows)
        this is Failure && term == query -> Display.Failure
        else -> Display.Loading
    }

    companion object {
        const val RESULT_LIMIT = 50
    }
}
