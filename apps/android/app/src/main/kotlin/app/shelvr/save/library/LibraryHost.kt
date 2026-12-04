package app.shelvr.save.library

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.runtime.toMutableStateList
import androidx.lifecycle.viewmodel.compose.viewModel

sealed interface LibraryRoute {
    data object Home : LibraryRoute

    data object Saves : LibraryRoute

    data object Review : LibraryRoute

    data object Cities : LibraryRoute

    data class Item(val id: String) : LibraryRoute

    data class EditPlaces(val id: String) : LibraryRoute

    val key: String
        get() = when (this) {
            Home -> "home"
            Saves -> "saves"
            Review -> "review"
            Cities -> "cities"
            is Item -> "item:$id"
            is EditPlaces -> "places:$id"
        }

    companion object {
        fun from(key: String): LibraryRoute? = when {
            key == "home" -> Home
            key == "saves" -> Saves
            key == "review" -> Review
            key == "cities" -> Cities
            key.startsWith("item:") -> Item(key.removePrefix("item:"))
            key.startsWith("places:") -> EditPlaces(key.removePrefix("places:"))
            else -> null
        }
    }
}

private val StackSaver = listSaver<SnapshotStateList<LibraryRoute>, String>(
    save = { stack -> stack.map { it.key } },
    restore = { keys -> keys.mapNotNull(LibraryRoute::from).ifEmpty { listOf(LibraryRoute.Home) }.toMutableStateList() },
)

@Composable
fun LibraryHost(openUrl: (String) -> Unit, onExit: (() -> Unit)? = null, openCity: ((String) -> Unit)? = null) {
    val library: LibraryViewModel = viewModel()
    val stack = rememberSaveable(saver = StackSaver) { mutableListOf<LibraryRoute>(LibraryRoute.Home).toMutableStateList() }
    val saved = rememberSaveableStateHolder()
    var forward by remember { mutableStateOf(true) }
    val push: (LibraryRoute) -> Unit = {
        forward = true
        stack.add(it)
    }
    val pop: () -> Unit = {
        forward = false
        if (stack.size > 1) saved.removeState(stack.removeAt(stack.lastIndex).key) else onExit?.invoke()
    }
    BackHandler(enabled = stack.size > 1 || onExit != null, onBack = pop)
    val leave: (LibraryRoute) -> () -> Unit = { route -> { if (stack.lastOrNull() == route) pop() } }
    AnimatedContent(
        targetState = stack.last(),
        transitionSpec = {
            val direction = if (forward) 1 else -1
            (slideInHorizontally(tween(280)) { it / 4 * direction } + fadeIn(tween(200))) togetherWith
                (slideOutHorizontally(tween(280)) { -it / 4 * direction } + fadeOut(tween(160)))
        },
        label = "library",
    ) { route ->
        saved.SaveableStateProvider(route.key) {
            when (route) {
                LibraryRoute.Home -> LibraryHomeScreen(library, push, onBack = onExit)
                LibraryRoute.Saves -> LibraryListScreen(library, review = false, push, pop)
                LibraryRoute.Review -> LibraryListScreen(library, review = true, push, pop)
                LibraryRoute.Cities -> LibraryCitiesScreen(library, pop, openCity)
                is LibraryRoute.Item -> LibraryItemScreen(route.id, library.repository, push, pop, leave(route), openUrl)
                is LibraryRoute.EditPlaces -> PlaceEditorScreen(route.id, library.repository, pop, leave(route))
            }
        }
    }
}
