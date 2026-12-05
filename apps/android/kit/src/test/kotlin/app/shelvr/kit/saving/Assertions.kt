package app.shelvr.kit.saving

import org.junit.Assert.assertNotNull
import org.junit.Assert.fail

internal inline fun <reified T : Throwable> assertThrows(block: () -> Unit): T {
    try {
        block()
    } catch (error: Throwable) {
        if (error is T) return error
        throw error
    }
    fail("Expected ${T::class.simpleName}")
    error("unreachable")
}

internal fun <T : Any> requireValue(value: T?): T {
    assertNotNull(value)
    return value!!
}
