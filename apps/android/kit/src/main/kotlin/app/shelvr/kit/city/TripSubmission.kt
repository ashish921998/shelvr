package app.shelvr.kit.city

import java.util.UUID

class TripSubmission(private val newId: () -> String = { UUID.randomUUID().toString() }) {
    private var form: ConvexCall? = null
    private var current = newId()

    fun stamp(call: ConvexCall): ConvexCall {
        if (call != form) {
            form = call
            current = newId()
        }
        return call.copy(args = call.args + ("operationId" to current))
    }

    fun finish() {
        form = null
    }
}
