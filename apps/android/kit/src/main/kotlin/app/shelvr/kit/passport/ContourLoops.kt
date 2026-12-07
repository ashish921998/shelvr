package app.shelvr.kit.passport

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

data class ContourPoint(val x: Double, val y: Double)

object ContourLoops {
    const val LOOP_COUNT = 7
    const val POINT_COUNT = 48

    fun loops(seed: UInt): List<List<ContourPoint>> {
        var state = seed
        fun next(): Double {
            state = ((state xor (state shr 15)) * 2246822507u) + 374761393u
            return state.toDouble() / 4294967296.0
        }
        val waves = listOf(2.0, 3.0, 5.0).map { frequency ->
            val amplitude = 0.04 + next() * 0.05
            Triple(frequency, amplitude, next() * 2 * PI)
        }
        return (0 until LOOP_COUNT).map { ring ->
            val base = (8 + ring * 9).toDouble()
            val drift = ring * 0.35
            val points = (0 until POINT_COUNT).map { step ->
                val angle = step.toDouble() / POINT_COUNT * 2 * PI
                val wobble = waves.fold(1.0) { sum, (frequency, amplitude, phase) -> sum + amplitude * sin(frequency * angle + phase + drift) }
                ContourPoint(50 + cos(angle) * base * 1.6 * wobble, 50 + sin(angle) * base * wobble)
            }
            points + points.first()
        }
    }
}
