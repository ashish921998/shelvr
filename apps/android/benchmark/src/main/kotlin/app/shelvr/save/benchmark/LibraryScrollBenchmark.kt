package app.shelvr.save.benchmark

import androidx.benchmark.macro.FrameTimingMetric
import androidx.benchmark.macro.junit4.MacrobenchmarkRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LibraryScrollBenchmark {
    @get:Rule
    val rule = MacrobenchmarkRule()

    @Before
    fun reset() = Target.reset()

    @Test
    fun scrollLibrary() = rule.measureRepeated(
        packageName = Target.PACKAGE,
        metrics = listOf(FrameTimingMetric()),
        iterations = 5,
        setupBlock = {
            Target.prepare(this)
            Target.openLibrary(this)
        },
    ) {
        val x = device.displayWidth / 2
        val low = device.displayHeight * 4 / 5
        val high = device.displayHeight / 4
        repeat(3) { device.swipe(x, low, x, high, 10) }
        repeat(3) { device.swipe(x, high, x, low, 10) }
        device.waitForIdle()
    }
}
