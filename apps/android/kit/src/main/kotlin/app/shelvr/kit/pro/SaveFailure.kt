package app.shelvr.kit.pro

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

enum class SaveFailure(val stage: String, val imageReason: String, val photoMessage: String) {
    PRO_REQUIRED("pro_required", "other", "freePlan.photosNeedPro"),
    PHOTO_LIMIT("photo_limit", "photo_limit", "errors.photoLimit"),
    PHOTO_TOO_LARGE("image_too_large", "too_large", "errors.photoTooLarge"),
    PHOTO_EMPTY("image_empty", "other", "errors.photoEmpty"),
    OTHER("other", "other", "errors.savePhoto"),
    ;

    companion object {
        fun fromCode(code: String?): SaveFailure = when (code) {
            "pro_required" -> PRO_REQUIRED
            "photo_limit" -> PHOTO_LIMIT
            "image_too_large" -> PHOTO_TOO_LARGE
            "image_empty" -> PHOTO_EMPTY
            else -> OTHER
        }

        fun fromConvexErrorData(data: String?): SaveFailure = fromCode(jsonString(data, "code"))

        internal fun jsonString(data: String?, field: String): String? {
            if (data == null) return null
            val parsed = runCatching { Json.parseToJsonElement(data) }.getOrNull() as? JsonObject ?: return null
            return (parsed[field] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
        }
    }
}

class PhotoUploadFailure(val failure: SaveFailure) : Exception(failure.stage) {
    companion object {
        fun check(status: Int, body: String) {
            if (status in 200..299) return
            when (SaveFailure.jsonString(body, "error")) {
                "pro_required" -> throw PhotoUploadFailure(SaveFailure.PRO_REQUIRED)
                "image_too_large" -> throw PhotoUploadFailure(SaveFailure.PHOTO_TOO_LARGE)
                "image_empty" -> throw PhotoUploadFailure(SaveFailure.PHOTO_EMPTY)
                else -> throw PhotoUploadFailure(SaveFailure.OTHER)
            }
        }
    }
}
