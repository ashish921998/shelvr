package app.shelvr.save.push

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class NotificationPermissionTest {
    private fun outcome(wasGranted: Boolean = false, granted: Boolean = false, before: Boolean = false, after: Boolean = false) =
        NotificationPermission.outcome(wasGranted, granted, before, after)

    @Test
    fun aGrantFromTheDialogIsGranted() = assertEquals("granted", outcome(granted = true))

    @Test
    fun aPermissionAlreadyGrantedRecordsNothing() = assertNull(outcome(wasGranted = true, granted = true))

    @Test
    fun aFirstDenialRaisesTheRationaleAndIsDenied() = assertEquals("denied", outcome(before = false, after = true))

    @Test
    fun aSecondDenialClearsTheRationaleAndIsDenied() = assertEquals("denied", outcome(before = true, after = false))

    @Test
    fun aDismissedFirstDialogRecordsNothing() = assertNull(outcome(before = false, after = false))

    @Test
    fun aDismissedSecondDialogRecordsNothing() = assertNull(outcome(before = true, after = true))
}
