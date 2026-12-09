package app.shelvr.save.library

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import app.shelvr.kit.Backend
import app.shelvr.kit.library.LibraryBrowse
import app.shelvr.kit.library.LibraryCity
import app.shelvr.kit.library.LibraryFeed
import app.shelvr.kit.library.LibrarySave
import app.shelvr.kit.library.LibrarySearch
import app.shelvr.kit.library.UnplacedWatch
import app.shelvr.save.ShelvrApplication
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

class LibraryViewModel(application: Application) : AndroidViewModel(application) {
    private val app = application as ShelvrApplication
    val repository = LibraryRepository(app.client)
    val allowsFixtures = app.backend.environment.allowsAnonymousSignIn

    private val _feed = MutableStateFlow(LibraryFeed())
    private val _query = MutableStateFlow("")
    private val searchAttempt = MutableStateFlow(0)
    private val _search = MutableStateFlow<LibrarySearch>(LibrarySearch.Loading)
    private val _city = MutableStateFlow<String?>(null)
    private val _browse = MutableStateFlow(CityBrowse())
    private val browseAttempt = MutableStateFlow(0)
    private val _unplaced = MutableStateFlow<String?>(null)
    private val _cities = MutableStateFlow<CitiesState>(CitiesState.Loading)
    private val citiesAttempt = MutableStateFlow(0)
    private val _canResetFixtures = MutableStateFlow(false)
    private val _resetting = MutableStateFlow(false)
    private val _resetFailed = MutableStateFlow(false)
    private var resetJob: Job? = null

    val feed: StateFlow<LibraryFeed> = _feed.asStateFlow()
    val query: StateFlow<String> = _query.asStateFlow()
    val search: StateFlow<LibrarySearch> = _search.asStateFlow()
    val city: StateFlow<String?> = _city.asStateFlow()
    val browse: StateFlow<CityBrowse> = _browse.asStateFlow()
    val unplaced: StateFlow<String?> = _unplaced.asStateFlow()
    val cities: StateFlow<CitiesState> = _cities.asStateFlow()
    val canResetFixtures: StateFlow<Boolean> = _canResetFixtures.asStateFlow()
    val resetting: StateFlow<Boolean> = _resetting.asStateFlow()
    val resetFailed: StateFlow<Boolean> = _resetFailed.asStateFlow()

    sealed interface CitiesState {
        data object Loading : CitiesState

        data object Failed : CitiesState

        data class Loaded(val cities: List<LibraryCity>) : CitiesState
    }

    data class CityBrowse(val loaded: Pair<String, List<LibrarySave>>? = null, val failed: Boolean = false)

    init {
        viewModelScope.launch {
            app.backend.state.map { (it as? Backend.State.SignedIn)?.userId }.distinctUntilChanged().collectLatest { owner ->
                _feed.value = LibraryFeed()
                _query.value = ""
                resetJob?.cancel()
                _resetting.value = false
                _resetFailed.value = false
                _search.value = LibrarySearch.Loading
                _city.value = null
                _browse.value = CityBrowse()
                _unplaced.value = null
                _cities.value = CitiesState.Loading
                _canResetFixtures.value = false
                if (owner != null) coroutineScope { watch() }
            }
        }
    }

    private fun kotlinx.coroutines.CoroutineScope.watch() {
        launch { loadPages() }
        launch { runSearch() }
        launch { browseCity() }
        launch { watchUnplaced() }
        launch { loadCities() }
        if (allowsFixtures) {
            launch { repository.canResetFixtures().collect { result -> _canResetFixtures.value = result.getOrDefault(false) } }
        }
    }

    private suspend fun loadPages() = coroutineScope {
        val jobs = mutableMapOf<LibraryFeed.Load, Job>()
        _feed.map { it.loads }.distinctUntilChanged().collect { loads ->
            jobs.keys.filter { it !in loads }.forEach { jobs.remove(it)?.cancel() }
            for (load in loads.filter { it !in jobs }) {
                jobs[load] = launch {
                    repository.page(load.cursor).collect { result ->
                        result.fold(
                            onSuccess = { page -> _feed.update { it.receive(load.index, load.cursor, page) } },
                            onFailure = { _feed.update { it.fail(load.index, load.cursor) } },
                        )
                    }
                }
            }
        }
    }

    private suspend fun runSearch() {
        combine(_query.map { it.trim() }.distinctUntilChanged(), searchAttempt) { term, _ -> term }.collectLatest { term ->
            if (term.isEmpty()) {
                _search.value = LibrarySearch.Loading
                return@collectLatest
            }
            delay(SEARCH_DEBOUNCE_MS)
            repository.search(term).collect { result ->
                _search.value = result.fold({ LibrarySearch.Items(term, LibraryBrowse.ranked(it, term)) }, { LibrarySearch.Failure(term) })
            }
        }
    }

    private suspend fun browseCity() {
        val browsing = combine(_query.map { it.isBlank() }.distinctUntilChanged(), _city) { empty, city -> city.takeIf { empty } }
        combine(browsing, browseAttempt) { city, _ -> city }.collectLatest { city ->
            _browse.update { it.copy(failed = false) }
            if (city == null) return@collectLatest
            repository.citySaves(city).collect { result ->
                result.fold(
                    onSuccess = { saves -> _browse.value = CityBrowse(city to saves) },
                    onFailure = { _browse.update { it.copy(failed = true) } },
                )
            }
        }
    }

    private suspend fun watchUnplaced() = coroutineScope {
        var previous = emptyList<UnplacedWatch.Outcome>()
        var dismissal: Job? = null
        _feed.map { UnplacedWatch.outcomes(it.rows) }.distinctUntilChanged().collect { current ->
            UnplacedWatch.finished(previous, current)?.let { id ->
                _unplaced.value = id
                dismissal?.cancel()
                dismissal = launch {
                    delay(UNPLACED_TOAST_MS)
                    _unplaced.value = null
                }
            }
            previous = current
        }
    }

    private suspend fun loadCities() {
        citiesAttempt.collectLatest {
            _cities.value = CitiesState.Loading
            repository.cities().collect { result ->
                _cities.value = result.fold({ CitiesState.Loaded(it) }, { CitiesState.Failed })
            }
        }
    }

    fun setQuery(value: String) {
        _query.value = value
    }

    fun selectCity(name: String) = _city.update { if (it == name) null else name }

    fun retryBrowse() = browseAttempt.update { it + 1 }

    fun retrySearch() {
        _search.value = LibrarySearch.Loading
        searchAttempt.update { it + 1 }
    }

    fun loadMore() = _feed.update { it.loadMore() }

    fun retryFeed() = _feed.update { it.retry() }

    fun retryCities() = citiesAttempt.update { it + 1 }

    fun dismissUnplaced() {
        _unplaced.value = null
    }

    fun resetFixtures() {
        if (_resetting.value) return
        resetJob = viewModelScope.launch {
            _resetting.value = true
            _resetFailed.value = false
            try {
                repository.resetFixtures()
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                _resetFailed.value = true
            } finally {
                _resetting.value = false
            }
        }
    }

    private companion object {
        const val SEARCH_DEBOUNCE_MS = 250L
        const val UNPLACED_TOAST_MS = 8_000L
    }
}
