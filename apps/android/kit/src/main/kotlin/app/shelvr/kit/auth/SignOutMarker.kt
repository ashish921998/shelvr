package app.shelvr.kit.auth

import java.io.File
import java.io.IOException

class SignOutMarker(private val file: File) {
    enum class State { ABSENT, PENDING, INACCESSIBLE }

    val state: State
        get() = try {
            when {
                !file.exists() -> State.ABSENT
                file.isFile -> State.PENDING
                else -> State.INACCESSIBLE
            }
        } catch (_: SecurityException) {
            State.INACCESSIBLE
        }

    fun record() {
        file.parentFile?.mkdirs()
        if (!file.isFile && !file.createNewFile() && !file.isFile) throw IOException("Could not record the sign-out")
    }

    fun clear() {
        if (file.exists() && !file.delete()) throw IOException("Could not clear the sign-out")
    }
}
