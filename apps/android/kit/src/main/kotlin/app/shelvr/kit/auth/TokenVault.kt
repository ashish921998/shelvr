package app.shelvr.kit.auth

interface SecretStore {
    fun read(): String?

    fun readStrict(): String? = read()

    fun write(value: String?): Boolean
}

interface TokenVault {
    fun read(): AuthTokens?

    fun write(tokens: AuthTokens?): Boolean
}

class SecretTokenVault(private val store: SecretStore) : TokenVault {
    override fun read(): AuthTokens? =
        store.read()?.let { runCatching { authJson.decodeFromString(AuthTokens.serializer(), it) }.getOrNull() }

    override fun write(tokens: AuthTokens?): Boolean =
        store.write(tokens?.let { authJson.encodeToString(AuthTokens.serializer(), it) })
}
