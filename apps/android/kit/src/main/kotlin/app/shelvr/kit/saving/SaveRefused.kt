package app.shelvr.kit.saving

import app.shelvr.kit.pro.SaveFailure

class SaveRefused(val code: String?) : Exception(code ?: "refused") {
    companion object {
        const val PRO_REQUIRED = "pro_required"

        fun fromConvexErrorData(data: String?): SaveRefused = SaveRefused(SaveFailure.jsonString(data, "code"))

        fun stage(error: Throwable): String = if ((error as? SaveRefused)?.code == PRO_REQUIRED) PRO_REQUIRED else "other"
    }
}
