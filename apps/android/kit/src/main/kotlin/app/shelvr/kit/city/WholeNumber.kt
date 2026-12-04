package app.shelvr.kit.city

import kotlinx.serialization.KSerializer
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder

object WholeNumber : KSerializer<Int> {
    override val descriptor: SerialDescriptor = PrimitiveSerialDescriptor("app.shelvr.kit.city.WholeNumber", PrimitiveKind.DOUBLE)

    override fun deserialize(decoder: Decoder): Int = decoder.decodeDouble().toInt()

    override fun serialize(encoder: Encoder, value: Int) = encoder.encodeDouble(value.toDouble())
}
