package app.shelvr.save.library

import app.shelvr.kit.library.LibraryCity
import app.shelvr.kit.library.LibraryPage
import app.shelvr.kit.library.LibrarySave
import app.shelvr.kit.library.PlaceEdits
import app.shelvr.kit.library.PlaceMatches
import app.shelvr.kit.library.SavePlaces
import app.shelvr.kit.library.ServerError
import dev.convex.android.ConvexClientWithAuth
import dev.convex.android.ConvexError
import kotlinx.coroutines.flow.Flow
import kotlinx.serialization.json.JsonElement

class LibraryRepository(private val client: ConvexClientWithAuth<String>) {
    fun page(cursor: String?): Flow<Result<LibraryPage>> =
        client.subscribe("items:listItemsPage", mapOf("paginationOpts" to mapOf("numItems" to PAGE_SIZE, "cursor" to cursor)))

    fun search(query: String): Flow<Result<List<LibrarySave>>> = client.subscribe("items:searchItems", mapOf("query" to query))

    fun citySaves(city: String): Flow<Result<List<LibrarySave>>> = client.subscribe("items:listCitySaves", mapOf("city" to city))

    fun save(id: String): Flow<Result<LibrarySave?>> = client.subscribe("items:getItem", mapOf("id" to id))

    fun cities(): Flow<Result<List<LibraryCity>>> = client.subscribe("items:listCities")

    fun places(id: String): Flow<Result<SavePlaces?>> = client.subscribe("placeCorrections:getPlaces", mapOf("itemId" to id))

    suspend fun findPlace(query: String, city: String, id: String): PlaceMatches =
        client.action<PlaceMatches>("placeCorrectionSearch:search", mapOf("itemId" to id, "city" to city, "query" to query))

    suspend fun savePlaces(edits: PlaceEdits, id: String) {
        client.mutation<JsonElement?>("placeCorrections:savePlaces", edits.arguments(id))
    }

    suspend fun retry(id: String): Boolean = client.mutation<Boolean>("items:reprocessItem", mapOf("id" to id))

    suspend fun markOpened(id: String) {
        client.mutation<JsonElement?>("notifications:markItemOpened", mapOf("itemId" to id))
    }

    suspend fun delete(id: String) {
        client.mutation<JsonElement?>("items:deleteItem", mapOf("id" to id))
    }

    fun canResetFixtures(): Flow<Result<Boolean>> = client.subscribe("devFixtures:canResetCurrentUser")

    suspend fun resetFixtures() {
        client.mutation<JsonElement?>("devFixtures:resetCurrentUser")
    }

    companion object {
        private const val PAGE_SIZE = 40.0

        fun needsPro(error: Throwable): Boolean = ServerError.code((error as? ConvexError)?.data) == "pro_required"
    }
}
