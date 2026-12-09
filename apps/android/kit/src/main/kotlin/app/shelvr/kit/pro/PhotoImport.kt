package app.shelvr.kit.pro

interface PhotoSaveBackend {
    suspend fun beginImageImport(operationId: String): BeginImageImport
    suspend fun upload(url: String, contentType: String, bytes: ByteArray): UploadResponse
    suspend fun attachImageUpload(operationId: String, storageId: String): String?
    suspend fun finalizeImageImport(operationId: String, aspectRatio: Double, saveSource: String, analyticsSessionId: String?): String
}

sealed interface BeginImageImport {
    data class Upload(val uploadUrl: String) : BeginImageImport
    data class Complete(val itemId: String) : BeginImageImport
}

data class UploadResponse(val status: Int, val body: String)

data class ImportPhoto(val bytes: ByteArray, val contentType: String, val aspectRatio: Double) {
    override fun equals(other: Any?) =
        other is ImportPhoto && bytes.contentEquals(other.bytes) && contentType == other.contentType && aspectRatio == other.aspectRatio
    override fun hashCode() = bytes.contentHashCode() * 31 + contentType.hashCode()
}

object PhotoSave {
    const val MAX_PIXEL_SIZE = 1600

    fun operationId(uuid: String): String = "image:$uuid"

    suspend fun save(
        photo: ImportPhoto,
        backend: PhotoSaveBackend,
        operationId: String,
        saveSource: String = "photo_import",
        analyticsSessionId: String? = null,
        checkpoint: () -> Unit,
    ): String {
        checkpoint()
        val begin = backend.beginImageImport(operationId)
        checkpoint()
        val url = when (begin) {
            is BeginImageImport.Complete -> return begin.itemId
            is BeginImageImport.Upload -> begin.uploadUrl
        }
        val response = backend.upload(url, photo.contentType, photo.bytes)
        PhotoUploadFailure.check(response.status, response.body)
        val storageId = SaveFailure.jsonString(response.body, "storageId") ?: throw PhotoUploadFailure(SaveFailure.OTHER)
        checkpoint()
        if (backend.attachImageUpload(operationId, storageId) != null) throw PhotoUploadFailure(SaveFailure.OTHER)
        checkpoint()
        return backend.finalizeImageImport(operationId, photo.aspectRatio, saveSource, analyticsSessionId)
    }
}
