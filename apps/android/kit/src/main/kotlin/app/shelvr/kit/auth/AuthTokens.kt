package app.shelvr.kit.auth

import java.util.Base64
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
data class AuthTokens(val token: String, val refreshToken: String) {
    val lifetimeMillis: Long? get() = Jwt.claims(token)?.let { (it.exp - it.iat) * 1000 }

    override fun toString(): String = "AuthTokens(redacted)"

    companion object {
        fun ownerId(token: String): String? {
            val parts = Jwt.claims(token)?.sub?.split("|", limit = 2) ?: return null
            return parts.takeIf { it.size == 2 }?.first()?.ifEmpty { null }
        }
    }
}

object Jwt {
    @Serializable
    data class Claims(val sub: String? = null, val iat: Long, val exp: Long)

    private val json = Json { ignoreUnknownKeys = true }

    fun claims(jwt: String): Claims? {
        val parts = jwt.split(".")
        if (parts.size != 3) return null
        return runCatching {
            json.decodeFromString<Claims>(String(Base64.getUrlDecoder().decode(parts[1].trimEnd('='))))
        }.getOrNull()
    }
}
