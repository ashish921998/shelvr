package app.shelvr.save.social

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Person
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.shelvr.kit.city.ConvexCall
import app.shelvr.kit.passport.PassportSection
import app.shelvr.kit.social.ListPlaceSearch
import app.shelvr.kit.social.ListSavePlace
import app.shelvr.kit.social.SharedListDetail
import app.shelvr.kit.social.SocialCalls
import app.shelvr.save.R
import app.shelvr.save.chipCheck
import app.shelvr.save.city.CityScaffold
import app.shelvr.save.city.EmptyState
import app.shelvr.save.city.Loaded
import app.shelvr.save.city.Loading
import app.shelvr.save.city.RetryBox
import app.shelvr.save.city.act
import app.shelvr.save.city.collect
import app.shelvr.save.city.mutate
import app.shelvr.save.city.perform
import app.shelvr.save.city.rememberCityBackend
import app.shelvr.save.city.value
import app.shelvr.save.platform.Analytics
import app.shelvr.save.pro.ProGateHost
import app.shelvr.save.pro.activityPro
import app.shelvr.save.pro.rememberProGate
import kotlinx.coroutines.delay

@Composable
fun AddListPlaceScreen(listId: String, initialCity: String?, back: () -> Unit, done: () -> Unit) {
    val backend = rememberCityBackend()
    var retry by remember { mutableStateOf(0) }
    val detail by backend.collect<SharedListDetail?>(SocialCalls.list(listId), listId to retry)
    CityScaffold(stringResource(R.string.tripPlanner_addPlace), back) { padding ->
        when (val state = detail) {
            Loaded.Loading -> Loading(Modifier.padding(padding))
            is Loaded.Failed -> RetryBox({ retry++ }, Modifier.padding(padding))
            is Loaded.Ready -> state.value?.let { AddPlaceBody(it, initialCity, done, Modifier.padding(padding)) }
                ?: EmptyState(Icons.Filled.Person, stringResource(R.string.sharedLists_goneTitle), null, Modifier.padding(padding))
        }
    }
}

@Composable
private fun AddPlaceBody(detail: SharedListDetail, initialCity: String?, done: () -> Unit, modifier: Modifier) {
    val backend = rememberCityBackend()
    val gate = rememberProGate("shared_list_search")
    val busy by gate.busy.collectAsStateWithLifecycle()
    var city by rememberSaveable { mutableStateOf(initialCity?.takeIf { it in detail.cities }.orEmpty()) }
    var search by rememberSaveable { mutableStateOf("") }
    var result by remember { mutableStateOf<ListPlaceSearch?>(null) }
    var searchFailed by remember { mutableStateOf(false) }
    var noAddition by remember { mutableStateOf(false) }
    var retry by remember { mutableStateOf(0) }
    val selected = city.ifEmpty { detail.cities.firstOrNull().orEmpty() }
    if (!detail.covered) {
        Column(modifier.fillMaxSize().testTag("list_not_covered")) {
            EmptyState(Icons.Filled.Lock, stringResource(R.string.sharedLists_notCoveredTitle), stringResource(R.string.sharedLists_notCoveredBody))
            Button(onClick = { gate.askToPurchase() }, modifier = Modifier.padding(horizontal = 32.dp).fillMaxWidth()) {
                Text(stringResource(R.string.planGate_seePlans))
            }
        }
        ProGateHost(gate, activityPro())
        return
    }
    LaunchedEffect(selected, search, retry) {
        result = null
        searchFailed = false
        if (search.trim().length < 2 || selected.isEmpty()) return@LaunchedEffect
        delay(300)
        try {
            result = backend.act<ListPlaceSearch>(SocialCalls.search(detail.id, selected, search, backend.locale))
        } catch (error: Exception) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            searchFailed = true
        }
    }
    val saves by backend.collect<List<ListSavePlace>>(ConvexCall("mapPlaces:listMapPlaces"))
    val words = search.split(Regex("\\s+")).filter { it.isNotEmpty() }
    val fromSaves = saves.value.orEmpty().filter { place ->
        PassportSection.cityKey(place.city) == PassportSection.cityKey(selected) &&
            words.all { place.name.contains(it, ignoreCase = true) } &&
            detail.places.none { it.matches(place.name, place.lat, place.lng, place.appleId, place.itemId) }
    }
    LazyColumn(modifier.fillMaxSize().testTag("add_list_place")) {
        item(key = "cities") {
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                detail.cities.forEach { name -> FilterChip(selected = name == selected, onClick = { city = name }, label = { Text(name) }, leadingIcon = chipCheck(name == selected)) }
            }
        }
        item(key = "search") {
            OutlinedTextField(
                value = search,
                onValueChange = { search = it },
                placeholder = { Text(stringResource(R.string.map_searchPlaceholder)) },
                singleLine = true,
                enabled = !busy,
                modifier = Modifier.fillMaxWidth().padding(16.dp).testTag("list_place_search"),
            )
        }
        if (fromSaves.isNotEmpty()) {
            item(key = "saves-title") { Title(stringResource(R.string.tripPlanner_fromSaves)) }
            items(fromSaves, key = { "save-" + it.id }) { place ->
                PlaceOption(place.name, null, enabled = !busy) {
                    val account = backend.userId
                    gate.run({
                        val added = backend.mutate<Double>(SocialCalls.addSaved(place, detail.id)) > 0
                        if (added && account == backend.userId) Analytics.capture("shared_list_place_added", mapOf("from" to "save"))
                        if (added) done() else noAddition = true
                    })
                }
            }
        }
        items(result?.places.orEmpty(), key = { "found-" + it.id }) { place ->
            val included = detail.places.any { it.matches(place.name, place.lat, place.lng, place.appleId, null) }
            PlaceOption(place.name, if (included) stringResource(R.string.sharedLists_onList) else place.area, enabled = !busy && !included) {
                val account = backend.userId
                gate.run({
                    backend.perform(SocialCalls.addFound(place, selected, detail.id))
                    if (account == backend.userId) Analytics.capture("shared_list_place_added", mapOf("from" to "search"))
                    done()
                })
            }
        }
        val found = result
        if (found?.available == false) item(key = "unavailable") { Note(stringResource(R.string.tripPlanner_searchUnavailable)) }
        if (found?.available == true && found.places.isEmpty()) item(key = "none") { Note(stringResource(R.string.tripPlanner_searchEmpty)) }
        if (searchFailed || found?.available == false) {
            item(key = "retry") { TextButton(onClick = { retry++ }, modifier = Modifier.padding(horizontal = 8.dp)) { Text(stringResource(R.string.common_retry)) } }
        }
    }
    if (noAddition) Notice(stringResource(R.string.tripPlanner_addFailed)) { noAddition = false }
    ProGateHost(gate, activityPro())
}

@Composable
private fun PlaceOption(title: String, detail: String?, enabled: Boolean, onClick: () -> Unit) {
    ListItem(
        headlineContent = { Text(title) },
        supportingContent = detail?.let { { Text(it) } },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        modifier = Modifier.clickable(enabled = enabled, onClick = onClick).testTag("list_place_option"),
    )
}

@Composable
private fun Title(text: String) {
    Text(text, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
}

@Composable
private fun Note(text: String) {
    Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(16.dp))
}
