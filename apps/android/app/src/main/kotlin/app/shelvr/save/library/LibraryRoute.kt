package app.shelvr.save.library

import android.net.Uri
import androidx.activity.ComponentActivity
import androidx.activity.compose.LocalActivity
import androidx.compose.runtime.Composable
import androidx.lifecycle.viewmodel.compose.viewModel
import app.shelvr.kit.links.AppLink

sealed interface LibraryRoute {
    data object Saves : LibraryRoute

    data object Review : LibraryRoute

    data object Cities : LibraryRoute

    data class Item(val id: String, val from: String? = null) : LibraryRoute

    data class EditPlaces(val id: String) : LibraryRoute

    val link: String
        get() = when (this) {
            Saves -> "/saves"
            Review -> "/saves?filter=unplaced"
            Cities -> "/cities"
            is Item -> "/item/${Uri.encode(id)}" + from?.let { "?from=${Uri.encode(it)}" }.orEmpty()
            is EditPlaces -> "/edit-save-places?itemId=${Uri.encode(id)}"
        }

    companion object {
        fun from(link: AppLink): LibraryRoute? {
            val id = link.path.getOrNull(1)
            return when (link.path.firstOrNull()) {
                "saves" -> if (link.parameter("filter") == "unplaced") Review else Saves
                "cities" -> Cities.takeIf { link.query.isEmpty() && link.path.size == 1 }
                "item" -> id?.takeIf { it.isNotEmpty() }?.let { Item(it, link.parameter("from")) }
                "edit-save-places" -> link.parameter("itemId")?.takeIf { it.isNotEmpty() }?.let(::EditPlaces)
                else -> null
            }
        }
    }
}

@Composable
fun activityLibrary(): LibraryViewModel = viewModel(LocalActivity.current as ComponentActivity)
