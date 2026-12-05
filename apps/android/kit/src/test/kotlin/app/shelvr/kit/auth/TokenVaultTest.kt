package app.shelvr.kit.auth

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TokenVaultTest {
    @Test
    fun tokensRoundTripAndNullClearsThem() {
        val store = MemoryStore()
        val vault = SecretTokenVault(store)
        assertTrue(vault.write(tokens("a")))
        assertEquals(tokens("a"), SecretTokenVault(store).read())
        assertTrue(vault.write(null))
        assertNull(store.value)
        assertNull(vault.read())
    }

    @Test
    fun anUndecodablePayloadReadsAsNoSession() {
        assertNull(SecretTokenVault(MemoryStore("not json")).read())
    }

    @Test
    fun aStoreThatCannotWriteReportsIt() {
        val store = MemoryStore(canWrite = false)
        assertFalse(SecretTokenVault(store).write(tokens("a")))
        assertNull(store.value)
    }
}
