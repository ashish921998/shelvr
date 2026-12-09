package app.shelvr.save.pro

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.shelvr.kit.pro.BeginImageImport
import app.shelvr.kit.pro.ImportPhoto
import app.shelvr.kit.pro.PhotoSave
import app.shelvr.kit.pro.PhotoSaveBackend
import app.shelvr.kit.pro.PhotoUploadFailure
import app.shelvr.kit.pro.SaveFailure
import app.shelvr.kit.pro.UploadResponse
import app.shelvr.save.R
import dev.convex.android.ConvexClientWithAuth
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import kotlin.math.max
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable

object PhotoNormalizer {
    private val PNG_SIGNATURE = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)

    fun normalize(input: ByteArray): ImportPhoto {
        val png = input.size >= PNG_SIGNATURE.size && input.copyOfRange(0, PNG_SIGNATURE.size).contentEquals(PNG_SIGNATURE)
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(input, 0, input.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw IOException("unreadable image")
        var sample = 1
        while (max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= PhotoSave.MAX_PIXEL_SIZE) sample *= 2
        val decoded = BitmapFactory.decodeByteArray(input, 0, input.size, BitmapFactory.Options().apply { inSampleSize = sample })
            ?: throw IOException("unreadable image")
        val orientation = runCatching {
            ExifInterface(ByteArrayInputStream(input)).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
        }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)
        val scale = minOf(1f, PhotoSave.MAX_PIXEL_SIZE.toFloat() / max(decoded.width, decoded.height))
        val matrix = Matrix().apply {
            postScale(scale, scale)
            when (orientation) {
                ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> postScale(-1f, 1f)
                ExifInterface.ORIENTATION_ROTATE_180 -> postRotate(180f)
                ExifInterface.ORIENTATION_FLIP_VERTICAL -> postScale(1f, -1f)
                ExifInterface.ORIENTATION_TRANSPOSE -> { postRotate(90f); postScale(-1f, 1f) }
                ExifInterface.ORIENTATION_ROTATE_90 -> postRotate(90f)
                ExifInterface.ORIENTATION_TRANSVERSE -> { postRotate(-90f); postScale(-1f, 1f) }
                ExifInterface.ORIENTATION_ROTATE_270 -> postRotate(-90f)
            }
        }
        val image = Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
        val output = ByteArrayOutputStream()
        image.compress(if (png) Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG, 80, output)
        return ImportPhoto(output.toByteArray(), if (png) "image/png" else "image/jpeg", image.width.toDouble() / image.height)
    }
}

@Serializable
private data class BeginRow(val kind: String, val itemId: String? = null, val uploadUrl: String? = null)

@Serializable
private data class AttachRow(val error: String? = null)

class ConvexPhotoSaveBackend(private val client: ConvexClientWithAuth<String>) : PhotoSaveBackend {
    override suspend fun beginImageImport(operationId: String): BeginImageImport {
        val row = client.mutation<BeginRow>("items:beginImageImport", mapOf("operationId" to operationId))
        return when {
            row.kind == "complete" && row.itemId != null -> BeginImageImport.Complete(row.itemId)
            row.kind == "upload" && row.uploadUrl != null -> BeginImageImport.Upload(row.uploadUrl)
            else -> throw IOException("unexpected image import state")
        }
    }

    override suspend fun upload(url: String, contentType: String, bytes: ByteArray): UploadResponse = withContext(Dispatchers.IO) {
        val connection = URL(url).openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = 30_000
            connection.readTimeout = 60_000
            connection.requestMethod = "POST"
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", contentType)
            connection.setFixedLengthStreamingMode(bytes.size)
            connection.outputStream.use { it.write(bytes) }
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            UploadResponse(status, stream?.use { it.readBytes().decodeToString() } ?: "")
        } finally {
            connection.disconnect()
        }
    }

    override suspend fun attachImageUpload(operationId: String, storageId: String): String? =
        client.mutation<AttachRow>("items:attachImageUpload", mapOf("operationId" to operationId, "storageId" to storageId)).error

    override suspend fun finalizeImageImport(operationId: String, aspectRatio: Double, saveSource: String, analyticsSessionId: String?): String {
        val args = buildMap<String, Any?> {
            put("operationId", operationId)
            put("aspectRatio", aspectRatio)
            put("saveSource", saveSource)
            if (analyticsSessionId != null) put("analyticsSessionId", analyticsSessionId)
        }
        return client.mutation<String>("items:finalizeImageImport", args)
    }
}

fun SaveFailure.photoMessage(): Int = when (this) {
    SaveFailure.PRO_REQUIRED -> R.string.freePlan_photosNeedPro
    SaveFailure.PHOTO_LIMIT -> R.string.errors_photoLimit
    SaveFailure.PHOTO_TOO_LARGE -> R.string.errors_photoTooLarge
    SaveFailure.PHOTO_EMPTY -> R.string.errors_photoEmpty
    SaveFailure.OTHER -> R.string.errors_savePhoto
}

internal const val MAX_PHOTO_INPUT_BYTES = 32 * 1024 * 1024

private fun readPhoto(context: Context, uri: Uri): ByteArray =
    context.contentResolver.openInputStream(uri)?.use { input ->
        val output = ByteArrayOutputStream()
        val buffer = ByteArray(64 * 1024)
        while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            if (output.size() + read > MAX_PHOTO_INPUT_BYTES) throw PhotoUploadFailure(SaveFailure.PHOTO_TOO_LARGE)
            output.write(buffer, 0, read)
        }
        output.toByteArray()
    } ?: throw IOException("photo unavailable")

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun PhotoSaveScreen(pro: ProViewModel, onDone: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var selection by rememberSaveable { mutableStateOf<Uri?>(null) }
    var operationId by rememberSaveable { mutableStateOf(UUID.randomUUID().toString()) }
    var failure by rememberSaveable { mutableStateOf<SaveFailure?>(null) }
    var offered by rememberSaveable { mutableStateOf<String?>(null) }
    var billing by remember { mutableStateOf<BillingDestination?>(null) }
    var request by remember { mutableStateOf<Job?>(null) }
    val picker = rememberLauncherForActivityResult(PickVisualMedia()) { uri ->
        if (uri != null) {
            selection = uri
            operationId = UUID.randomUUID().toString()
            failure = null
        }
    }

    fun offerPlans() {
        offered = operationId
        Pro.funnel.block("add")
        billing = BillingDestination.PAYWALL
    }

    fun save() {
        val uri = selection ?: return
        val owner = pro.liveAccount() ?: return
        if (request != null) return
        val saveOperation = PhotoSave.operationId(operationId)
        val properties = mapOf("save_source" to "photo_import", "save_kind" to "image", "operation_id" to saveOperation)
        failure = null
        Pro.capture("save_attempt_started", properties)
        request = scope.launch {
            try {
                val photo = withContext(Dispatchers.Default) { PhotoNormalizer.normalize(readPhoto(context, uri)) }
                PhotoSave.save(photo, ConvexPhotoSaveBackend(pro.client), saveOperation) {
                    if (!pro.isCurrent(owner)) throw CancellationException("account changed")
                }
                if (!pro.isCurrent(owner)) return@launch
                Pro.capture("images_saved", mapOf("image_count" to 1))
                Pro.funnel.resume("add")?.let { Pro.capture("paywall_blocked_action_resumed", it) }
                onDone()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                if (!pro.isCurrent(owner)) return@launch
                val saveFailure = error.saveFailure()
                failure = saveFailure
                Pro.capture("save_failed", properties + ("stage" to saveFailure.stage))
                Pro.capture("images_save_failed", mapOf("reason" to saveFailure.imageReason, "image_count" to 1))
                if (saveFailure == SaveFailure.PRO_REQUIRED && offered != operationId) offerPlans()
            } finally {
                request = null
            }
        }
    }

    val resumed by pro.resumedPhoto.collectAsStateWithLifecycle()
    val idle = request == null
    LaunchedEffect(resumed, idle) {
        val held = resumed ?: return@LaunchedEffect
        if (idle && held == offered && held == operationId && selection != null && pro.claimPhotoResume(held)) save()
    }

    Dialog(onDismissRequest = onDone, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Surface(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }.testTag("photo_save"), color = MaterialTheme.colorScheme.background) {
            PersonalAccess(onDone, busy = request != null, pro = pro) {
                Column(Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()).padding(24.dp)) {
                    Row {
                        TextButton(onClick = { request?.cancel(); onDone() }) { Text(stringResource(R.string.common_close)) }
                        Spacer(Modifier.weight(1f))
                        TextButton(onClick = ::save, enabled = selection != null && request == null, modifier = Modifier.testTag("photo_save_button")) {
                            Text(stringResource(R.string.common_save))
                        }
                    }
                    Text(stringResource(R.string.item_photo), style = MaterialTheme.typography.headlineMedium, modifier = Modifier.padding(vertical = 16.dp))
                    OutlinedButton(
                        onClick = { picker.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly)) },
                        enabled = request == null,
                        modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("photo_pick"),
                    ) { Text((if (selection == null) "" else "✓ ") + stringResource(R.string.item_photo)) }
                    if (request != null) {
                        Spacer(Modifier.padding(12.dp))
                        CircularProgressIndicator()
                    }
                    failure?.let { current ->
                        Spacer(Modifier.padding(12.dp))
                        Text(stringResource(current.photoMessage()), color = MaterialTheme.colorScheme.error, modifier = Modifier.testTag("photo_failure"))
                        if (current == SaveFailure.PRO_REQUIRED) {
                            Text(stringResource(R.string.freePlan_photosBody), style = MaterialTheme.typography.bodyMedium)
                            Button(onClick = ::offerPlans) { Text(stringResource(R.string.freePlan_seePlans)) }
                        }
                    }
                }
            }
        }
    }
    billing?.let { destination ->
        BillingSheet(
            destination,
            pro,
            onDismiss = { billing = null },
            placement = "add",
            onConfirmed = { offered?.let(pro::resumePhoto) },
            resumeAfterClose = true,
        )
    }
}
