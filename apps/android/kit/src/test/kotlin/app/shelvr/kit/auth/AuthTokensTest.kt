package app.shelvr.kit.auth

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AuthTokensTest {
    @Test
    fun theOwnerIsTheUserBeforeTheSession() {
        assertEquals("usera", AuthTokens.ownerId(jwt("a")))
    }

    @Test
    fun aSubjectWithoutAnOwnerNamesNoAccount() {
        for (sub in listOf("|session", "user-only", "")) {
            assertNull(sub, AuthTokens.ownerId(jwt("a", sub = sub)))
        }
    }

    @Test
    fun malformedTokensHaveNoClaims() {
        val noTimes = jwt("a").split(".").let { (header, _, signature) ->
            val payload = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString("""{"sub":"u|s"}""".toByteArray())
            "$header.$payload.$signature"
        }
        for (token in listOf("", "one.two", "a.b.c.d", "a.!!!.c", noTimes)) {
            assertNull(token, Jwt.claims(token))
            assertNull(token, AuthTokens.ownerId(token))
        }
    }
}
