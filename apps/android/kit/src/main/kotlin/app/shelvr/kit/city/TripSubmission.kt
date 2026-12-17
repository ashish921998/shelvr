package app.shelvr.kit.city

import java.util.UUID

class TripSubmission(private val newId: () -> String = { UUID.randomUUID().toString() }) {
    private var last: Pair<ConvexCall, String>? = null

    fun tag(call: ConvexCall): ConvexCall {
        val id = last?.takeIf { it.first == call }?.second ?: newId().also { last = call to it }
        return ConvexCall(call.name, call.args + ("operationId" to id))
    }
}
