package app.shelvr.kit.city

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerializationException
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder

object WholeNumber : KSerializer<Int> {
    override val descriptor: SerialDescriptor = PrimitiveSerialDescriptor("app.shelvr.kit.city.WholeNumber", PrimitiveKind.DOUBLE)

    override fun deserialize(decoder: Decoder): Int {
        val value = decoder.decodeDouble()
        if (value % 1.0 != 0.0 || value < Int.MIN_VALUE || value > Int.MAX_VALUE) throw SerializationException("Expected a whole number, got $value")
        return value.toInt()
    }

    override fun serialize(encoder: Encoder, value: Int) = encoder.encodeDouble(value.toDouble())
}
