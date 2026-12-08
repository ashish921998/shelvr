package app.shelvr.save.benchmark

import android.content.Intent
import android.os.SystemClock
import androidx.benchmark.macro.MacrobenchmarkScope
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until

object Target {
    const val PACKAGE = "app.shelvr.save.preview"
    private const val WAIT_MS = 60_000L
    private val MAP = By.res("map")
    private val MAP_READY = By.res("map_ready")
    private val SAVES = By.res("save_row")
    private val EMPTY = By.res("library_empty")
    private val WELCOME = By.res("welcome_sign_in")
    private val SIGN_IN = By.res("sign_in_anonymous")
    private val LIBRARY = By.res("library_home")
    private var ready = false

    fun reset() {
        ready = false
    }

    fun prepare(scope: MacrobenchmarkScope) {
        if (ready) return
        val device = scope.device
        device.executeShellCommand("pm grant $PACKAGE android.permission.POST_NOTIFICATIONS")
        scope.startActivityAndWait()
        when (firstOf(device, MAP, WELCOME, SIGN_IN)) {
            MAP -> Unit
            WELCOME -> {
                tap(device, WELCOME)
                tap(device, SIGN_IN)
                expect(device, MAP, "the map after signing in")
            }
            SIGN_IN -> {
                tap(device, SIGN_IN)
                expect(device, MAP, "the map after signing in")
            }
            else -> error("$PACKAGE showed neither the map nor a sign-in screen")
        }
        loadFixtures(device)
        scope.killProcess()
        ready = true
    }

    fun waitForMap(device: UiDevice) {
        expect(device, MAP_READY, "the map drawn")
        device.waitForIdle()
    }

    fun openLibrary(scope: MacrobenchmarkScope) {
        scope.startActivityAndWait { it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK) }
        expect(scope.device, MAP, "the map")
        tap(scope.device, By.res("tab_toggle"))
        expect(scope.device, LIBRARY, "the Library")
        check(findInLibrary(scope.device, SAVES) == SAVES) { "$PACKAGE never loaded the saved fixtures" }
        scrollToTop(scope.device)
        scope.device.waitForIdle()
    }

    private fun loadFixtures(device: UiDevice) {
        tap(device, By.res("tab_toggle"))
        expect(device, LIBRARY, "the Library")
        if (findInLibrary(device, SAVES, EMPTY) != SAVES) {
            tap(device, By.res("reset_fixtures"))
            check(findInLibrary(device, SAVES) == SAVES) { "$PACKAGE never showed the dev fixtures" }
        }
        tap(device, By.res("tab_toggle"))
        expect(device, MAP, "the map after loading fixtures")
    }

    private fun firstOf(device: UiDevice, vararg selectors: BySelector): BySelector? {
        val deadline = System.currentTimeMillis() + WAIT_MS
        while (System.currentTimeMillis() < deadline) {
            dismissDialogs(device)
            selectors.firstOrNull { device.wait(Until.hasObject(it), 1_000) }?.let { return it }
        }
        return null
    }

    private fun findInLibrary(device: UiDevice, vararg selectors: BySelector): BySelector? {
        val deadline = System.currentTimeMillis() + WAIT_MS
        var swipes = 0
        while (System.currentTimeMillis() < deadline) {
            dismissDialogs(device)
            selectors.firstOrNull { device.hasObject(it) }?.let { return it }
            if (swipes++ < 8) {
                swipe(device, from = 0.7f, to = 0.4f)
            } else {
                scrollToTop(device)
                swipes = 0
            }
            SystemClock.sleep(500)
        }
        return null
    }

    private fun scrollToTop(device: UiDevice) {
        repeat(5) { swipe(device, from = 0.35f, to = 0.8f) }
        device.waitForIdle()
    }

    private fun swipe(device: UiDevice, from: Float, to: Float) {
        val x = device.displayWidth / 2
        device.swipe(x, (device.displayHeight * from).toInt(), x, (device.displayHeight * to).toInt(), 20)
    }

    private fun tap(device: UiDevice, selector: BySelector) {
        dismissDialogs(device)
        val node = device.wait(Until.findObject(selector), WAIT_MS) ?: error("$PACKAGE never showed $selector")
        node.click()
    }

    private fun expect(device: UiDevice, selector: BySelector, what: String) {
        dismissDialogs(device)
        check(device.wait(Until.hasObject(selector), WAIT_MS)) { "$PACKAGE never showed $what" }
    }

    private fun dismissDialogs(device: UiDevice) {
        device.findObject(By.res("android:id/aerr_wait"))?.click()
        device.findObject(By.res("com.android.permissioncontroller:id/permission_deny_button"))?.click()
    }
}
