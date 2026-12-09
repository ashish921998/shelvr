package app.shelvr.kit.auth

import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.NoSuchFileException
import java.nio.file.attribute.BasicFileAttributes

class SignOutMarker(private val file: File) {
    enum class State { ABSENT, PENDING, INACCESSIBLE }

    val state: State
        get() = try {
            val attributes = Files.readAttributes(file.toPath(), BasicFileAttributes::class.java, LinkOption.NOFOLLOW_LINKS)
            if (attributes.isRegularFile) State.PENDING else State.INACCESSIBLE
        } catch (_: NoSuchFileException) {
            if (nearestExisting(file.parentFile)?.isDirectory == false) State.INACCESSIBLE else State.ABSENT
        } catch (_: IOException) {
            State.INACCESSIBLE
        } catch (_: SecurityException) {
            State.INACCESSIBLE
        }

    private tailrec fun nearestExisting(directory: File?): File? =
        if (directory == null || directory.exists()) directory else nearestExisting(directory.parentFile)

    fun record() {
        val path = file.toPath()
        path.parent?.let { Files.createDirectories(it) }
        Files.write(path, ByteArray(0))
    }

    fun clear() {
        Files.deleteIfExists(file.toPath())
    }
}
