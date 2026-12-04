package app.shelvr.kit.pro

import java.time.Instant
import java.time.ZoneOffset
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class ProRulesTest {
    private fun parse(link: String): Pair<List<String>, List<Pair<String, String?>>> {
        val (path, query) = link.split("?", limit = 2).let { it[0] to it.getOrNull(1) }
        val pairs = query?.split("&")?.map { part -> part.split("=", limit = 2).let { it[0] to it.getOrNull(1) } } ?: emptyList()
        return path.trim('/').split("/").filter { it.isNotEmpty() } to pairs
    }

    @Test
    fun onlyPersonalPlanningAndPlaceEditingNeedProOnEntry() {
        for (link in listOf("/date-plan", "/date-plan?city=Lisbon", "/new-trip", "/new-trip?mode=generate", "/edit-save-places?itemId=a")) {
            val (path, query) = parse(link)
            assertTrue(link, PlanRoutes.proPlacement(path, query) != null)
        }
        for (link in listOf("/go-out?city=Lisbon", "/date-plan?listId=a&city=Lisbon", "/new-trip?listId=a", "/trip-plan/a", "/item/a")) {
            val (path, query) = parse(link)
            assertNull(link, PlanRoutes.proPlacement(path, query))
        }
    }

    @Test
    fun lapsedMembersCanReachOnlySharedPlanningAndAccountRoutes() {
        for (link in listOf("/saves", "/item/a", "/date-plan?city=Lisbon", "/new-trip?listId=", "/date-plan?listId&listId=a", "/add")) {
            val (path, query) = parse(link)
            assertFalse(link, PlanRoutes.allowedWithoutPersonalAccess(path, query))
        }
        for (link in listOf("/settings", "/list-invite/t", "/shared-trip-links", "/collections", "/date-plan?listId=a&city=Lisbon", "/add-trip-stop?tripId=a&day=1")) {
            val (path, query) = parse(link)
            assertTrue(link, PlanRoutes.allowedWithoutPersonalAccess(path, query))
        }
    }

    @Test
    fun planReadsGatePersonalRoutesWhileSharedAccessRemainsAvailable() {
        for (link in listOf("/settings", "/profile", "/paywall", "/collections", "/shared-list/a", "/list-invite/t", "/passport-invite/t",
            "/shared-trip-links", "/date-plan?listId=a", "/trip-plan/a", "/add-trip-stop?tripId=a")) {
            val (path, query) = parse(link)
            assertFalse(link, PlanRoutes.needsLoadedPlan(path, query))
        }
        for (link in listOf("/saves", "/item/a", "/new-trip", "/date-plan?listId&listId=a", "/add-list-place?listId=")) {
            val (path, query) = parse(link)
            assertTrue(link, PlanRoutes.needsLoadedPlan(path, query))
        }
    }

    @Test
    fun entitlementMatchesTheServerRule() {
        val now = 1_000_000L
        assertTrue(ServerPlan("lifetime").entitled(now))
        assertTrue(ServerPlan("trialing", now + 1.0).entitled(now))
        assertFalse(ServerPlan("pro", now.toDouble()).entitled(now))
        assertFalse(ServerPlan("pro").entitled(now))
        assertFalse(ServerPlan("lapsed", now + 1e9).entitled(now))
        assertFalse(ServerPlan("none").entitled(now))
    }

    @Test
    fun theGateWaitsForThePlanAndTheAllowanceBeforeLocking() {
        assertTrue(PlanAccess().loading)
        assertTrue(PlanAccess(plan = ServerPlan("none")).loading)
        val pro = PlanAccess(plan = ServerPlan("lifetime"), pro = true)
        assertFalse(pro.loading)
        assertFalse(pro.locked)
        val lapsed = PlanAccess(plan = ServerPlan("lapsed"), receivedAllowance = true)
        assertTrue(lapsed.locked)
        assertTrue(lapsed.restrictsPersonalAccess)
        val free = lapsed.copy(allowance = FreeSaves(open = true, limit = 10, left = 3))
        assertFalse(free.locked)
        assertFalse(free.restrictsPersonalAccess)
        assertTrue(free.copy(failed = true).restrictsPersonalAccess)
    }

    @Test
    fun surveyResponsesKeepTheExistingReasonAndOutcomeContract() {
        assertEquals(
            listOf("too_expensive", "not_useful_enough", "missing_feature", "other"),
            CancelSurveyResponse.entries.filter { it.outcome == "submitted" }.map { it.raw },
        )
        assertEquals("dismissed", CancelSurveyResponse.SKIPPED.outcome)
        assertEquals(mapOf("outcome" to "dismissed"), CancelSurveyResponse.SKIPPED.respondArgs)
        assertEquals(mapOf("outcome" to "submitted", "reason" to "other"), CancelSurveyResponse.OTHER.respondArgs)
        assertNull(CancelSurveyResponse.from("unknown"))
    }

    @Test
    fun libraryReentryRequiresFreshCancellationEligibilityEvenWhenTheSceneStayedActive() {
        var state = CancelSurveyEligibility.CANCELLED
        assertEquals(CancelSurveyEligibility.CANCELLED, state.forVisit(home = true, active = true))
        state = state.forVisit(home = false, active = true)
        assertEquals(CancelSurveyEligibility.UNCHECKED, state)
        assertEquals(CancelSurveyEligibility.UNCHECKED, state.forVisit(home = true, active = true))
        assertEquals(CancelSurveyEligibility.UNCHECKED, CancelSurveyEligibility.INELIGIBLE.forVisit(home = true, active = false))
    }

    @Test
    fun captureFailuresUseOnlyStableCategories() {
        assertEquals("pro_required", SaveFailure.fromConvexErrorData("""{"code":"pro_required"}""").stage)
        assertEquals(SaveFailure.PHOTO_LIMIT, SaveFailure.fromConvexErrorData("""{"code":"photo_limit"}"""))
        assertEquals("other", SaveFailure.fromConvexErrorData("""{"code":"arbitrary private string"}""").stage)
        assertEquals(SaveFailure.OTHER, SaveFailure.fromConvexErrorData("not json"))
        assertEquals(SaveFailure.OTHER, SaveFailure.fromConvexErrorData(null))
    }

    @Test
    fun uploadRefusalsKeepTheirActionableCopy() {
        val tooLarge = assertThrows(PhotoUploadFailure::class.java) { PhotoUploadFailure.check(413, """{"error":"image_too_large"}""") }
        assertEquals("errors.photoTooLarge", tooLarge.failure.photoMessage)
        val empty = assertThrows(PhotoUploadFailure::class.java) { PhotoUploadFailure.check(400, """{"error":"image_empty"}""") }
        assertEquals("errors.photoEmpty", empty.failure.photoMessage)
        assertEquals(SaveFailure.OTHER, assertThrows(PhotoUploadFailure::class.java) { PhotoUploadFailure.check(500, "") }.failure)
        PhotoUploadFailure.check(200, """{"storageId":"s"}""")
    }

    private class FakeBackend(var begin: BeginImageImport, var attachError: String? = null, var uploadStatus: Int = 200) : PhotoSaveBackend {
        val calls = mutableListOf<String>()
        override suspend fun beginImageImport(operationId: String): BeginImageImport { calls += "begin:$operationId"; return begin }
        override suspend fun upload(url: String, contentType: String, bytes: ByteArray): UploadResponse {
            calls += "upload:$url:$contentType"
            return UploadResponse(uploadStatus, if (uploadStatus == 200) """{"storageId":"storage1"}""" else """{"error":"image_too_large"}""")
        }
        override suspend fun attachImageUpload(operationId: String, storageId: String): String? { calls += "attach:$storageId"; return attachError }
        override suspend fun finalizeImageImport(operationId: String, aspectRatio: Double, saveSource: String, analyticsSessionId: String?): String {
            calls += "finalize:$aspectRatio:$saveSource:$analyticsSessionId"
            return "item1"
        }
    }

    private suspend inline fun <reified T : Throwable> failing(block: () -> Unit): T {
        try {
            block()
        } catch (error: Throwable) {
            if (error is T) return error
            throw error
        }
        throw AssertionError("Expected ${T::class.simpleName}")
    }

    private val photo = ImportPhoto(byteArrayOf(1, 2, 3), "image/jpeg", 1.5)

    @Test
    fun photoSavesUploadAttachAndFinalizeUnderOneOperationId() = runTest {
        val backend = FakeBackend(BeginImageImport.Upload("https://upload"))
        val id = PhotoSave.save(photo, backend, PhotoSave.operationId("u1"), analyticsSessionId = "s") {}
        assertEquals("item1", id)
        assertEquals(
            listOf("begin:image:u1", "upload:https://upload:image/jpeg", "attach:storage1", "finalize:1.5:photo_import:s"),
            backend.calls,
        )
    }

    @Test
    fun aRetryAfterTheServerCommittedReturnsTheSameSave() = runTest {
        val backend = FakeBackend(BeginImageImport.Complete("item0"))
        assertEquals("item0", PhotoSave.save(photo, backend, "image:u1") {})
        assertEquals(listOf("begin:image:u1"), backend.calls)
    }

    @Test
    fun refusedUploadsAndAttachmentsStopBeforeFinalizing() = runTest {
        val tooLarge = FakeBackend(BeginImageImport.Upload("u"), uploadStatus = 413)
        assertEquals(SaveFailure.PHOTO_TOO_LARGE, failing<PhotoUploadFailure> { PhotoSave.save(photo, tooLarge, "image:a") {} }.failure)
        val refused = FakeBackend(BeginImageImport.Upload("u"), attachError = "storage_missing")
        failing<PhotoUploadFailure> { PhotoSave.save(photo, refused, "image:b") {} }
        assertFalse(refused.calls.any { it.startsWith("finalize") })
    }

    @Test
    fun aCheckpointThatThrowsStopsBeforeTheFirstMutation() = runTest {
        val backend = FakeBackend(BeginImageImport.Upload("u"))
        failing<IllegalStateException> { PhotoSave.save(photo, backend, "image:c") { error("signed out") } }
        assertTrue(backend.calls.isEmpty())
    }

    @Test
    fun paywallVariablesDescribeOneSharedFreeTrial() {
        val now = Instant.parse("2026-03-01T12:00:00Z")
        val week = TrialPeriod(TrialUnit.WEEK, 1)
        val products = listOf(
            PaywallProduct("weekly", week, TrialPeriod(TrialUnit.WEEK, 1), "USD", "$2.99"),
            PaywallProduct("annual", week, TrialPeriod(TrialUnit.YEAR, 1), "USD", "$29.99"),
        )
        val variables = PaywallVariables.build(products, setOf("annual"), now, ZoneOffset.UTC, { it.toString().take(10) }) { "offer ${it.formattedPrice}" }
        assertEquals(" · 2026-03-01", variables["trial_today"])
        assertEquals(" · 2026-03-06", variables["trial_day5"])
        assertEquals(" · 2026-03-08", variables["trial_day7"])
        assertEquals("2026-03-06", variables["trial_remind_date"])
        assertEquals("5", variables["trial_remind_day"])
        assertEquals("7", variables["trial_end_day"])
        assertEquals("offer $29.99", variables["trial_offer"])
        val mixed = products.mapIndexed { i, p -> if (i == 0) p.copy(freeTrial = TrialPeriod(TrialUnit.DAY, 3)) else p }
        val noDates = PaywallVariables.build(mixed, emptySet(), now, ZoneOffset.UTC, { "" }) { "x" }
        assertTrue(noDates.isEmpty())
    }
}
