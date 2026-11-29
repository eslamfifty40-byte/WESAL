package com.wesal.messenger.data.repository

import kotlinx.coroutines.tasks.await
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.util.Base64
import com.google.firebase.FirebaseApp
import com.wesal.messenger.core.util.SubscriptionRequestLogic
import java.io.ByteArrayOutputStream

fun uriToBase64Jpeg(uri: Uri, maxSide: Int = 720, quality: Int = 78): String {
    val ctx = FirebaseApp.getInstance().applicationContext
    return uriToBase64Jpeg(ctx, uri, maxSide, quality)
}

fun uriToBase64Jpeg(ctx: Context, uri: Uri, maxSide: Int = 720, quality: Int = 78): String {
    return uriToBase64Smart(ctx, uri, maxSide, quality, preserveAlphaIfPng = true)
}

private fun decodeArgbBitmap(ctx: Context, uri: Uri, maxSide: Int): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    ctx.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / sample > maxSide * 2) sample *= 2
    val opts = BitmapFactory.Options().apply {
        inSampleSize = sample
        inPreferredConfig = Bitmap.Config.ARGB_8888
    }
    var bmp = ctx.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, opts) } ?: return null
    val rot = try {
        ctx.contentResolver.openInputStream(uri)?.use {
            when (ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1)) {
                6 -> 90f
                3 -> 180f
                8 -> 270f
                else -> 0f
            }
        } ?: 0f
    } catch (_: Exception) {
        0f
    }
    if (rot != 0f) {
        val m = Matrix().apply { postRotate(rot) }
        bmp = Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, m, true)
    }
    val sc = maxSide.toFloat() / maxOf(bmp.width, bmp.height).coerceAtLeast(1)
    return if (sc < 1f) {
        Bitmap.createScaledBitmap(
            bmp,
            (bmp.width * sc).toInt().coerceAtLeast(1),
            (bmp.height * sc).toInt().coerceAtLeast(1),
            true
        )
    } else {
        bmp
    }
}

fun uriToBase64Smart(
    ctx: Context,
    uri: Uri,
    maxSide: Int = 720,
    quality: Int = 78,
    preserveAlphaIfPng: Boolean = true
): String {
    val small = decodeArgbBitmap(ctx, uri, maxSide) ?: return ""
    val mimeHint = runCatching { ctx.contentResolver.getType(uri).orEmpty().lowercase() }.getOrDefault("")
    val uriLower = uri.toString().lowercase()
    val hasAlpha = hasTransparency(small)
    val isAlphaCandidate = preserveAlphaIfPng &&
        (hasAlpha || uriLower.endsWith(".png") || uriLower.endsWith(".webp") || mimeHint.contains("png") || mimeHint.contains("webp"))

    if (isAlphaCandidate) {
        // First try lossless PNG if compact enough
        val bos = ByteArrayOutputStream()
        small.compress(Bitmap.CompressFormat.PNG, 100, bos)
        val pngBytes = bos.toByteArray()
        if (pngBytes.size <= 260_000) {
            return "data:image/png;base64," + Base64.encodeToString(pngBytes, Base64.NO_WRAP)
        }

        // Compress with WEBP (supports full ARGB transparency cleanly on API 26+) so alpha is NEVER lost to opaque JPEG
        var targetBmp = small
        repeat(3) { step ->
            if (step > 0) {
                val nextSide = (maxOf(targetBmp.width, targetBmp.height) * 0.72f).toInt().coerceAtLeast(192)
                val sc2 = nextSide.toFloat() / maxOf(targetBmp.width, targetBmp.height).coerceAtLeast(1)
                if (sc2 < 1f) {
                    targetBmp = Bitmap.createScaledBitmap(
                        targetBmp,
                        (targetBmp.width * sc2).toInt().coerceAtLeast(1),
                        (targetBmp.height * sc2).toInt().coerceAtLeast(1),
                        true
                    )
                }
            }
            var wq = quality.coerceIn(55, 92)
            while (wq >= 40) {
                val webpBos = ByteArrayOutputStream()
                @Suppress("DEPRECATION")
                targetBmp.compress(Bitmap.CompressFormat.WEBP, wq, webpBos)
                val webpBytes = webpBos.toByteArray()
                if (webpBytes.size <= 280_000) {
                    return "data:image/webp;base64," + Base64.encodeToString(webpBytes, Base64.NO_WRAP)
                }
                wq -= 12
            }
        }
        // Final guaranteed compact PNG preserving transparency
        val safeScale = 240f / maxOf(small.width, small.height).coerceAtLeast(1)
        val tiny = if (safeScale < 1f) {
            Bitmap.createScaledBitmap(
                small,
                (small.width * safeScale).toInt().coerceAtLeast(1),
                (small.height * safeScale).toInt().coerceAtLeast(1),
                true
            )
        } else small
        val finalBos = ByteArrayOutputStream()
        tiny.compress(Bitmap.CompressFormat.PNG, 100, finalBos)
        return "data:image/png;base64," + Base64.encodeToString(finalBos.toByteArray(), Base64.NO_WRAP)
    }

    var q = quality.coerceIn(35, 92)
    var bytes: ByteArray
    do {
        val bos = ByteArrayOutputStream()
        small.compress(Bitmap.CompressFormat.JPEG, q, bos)
        bytes = bos.toByteArray()
        q -= 12
    } while (bytes.size > 320_000 && q >= 40)

    return "data:image/jpeg;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)
}

/**
 * Round 12: encodes a picked ID image to compact JPEG bytes whose base64
 * form PROVABLY fits [SubscriptionRequestLogic]'s inline budget, walking
 * the pure encode plan (largest side + highest quality first, stepping
 * down only while the result would overflow the budget). The bytes serve
 * both payloads of a subscription request: they are what gets uploaded
 * to Storage, and — when Storage fails — what is inlined into the
 * Firestore doc as a `data:image/jpeg;base64,...` string.
 *
 * Returns the first fitting encode; if no step fits (not expected — the
 * last step is 384px/q28), the smallest encode produced; null only when
 * the source image cannot be decoded at all.
 */
fun encodeIdDocumentJpeg(ctx: Context, uri: Uri): ByteArray? {
    var smallest: ByteArray? = null
    val plan = SubscriptionRequestLogic.encodePlan()
    for (side in plan.map { it.maxSide }.distinct()) {
        val bmp = decodeArgbBitmap(ctx, uri, side) ?: break
        try {
            for (step in plan) {
                if (step.maxSide != side) continue
                val bos = ByteArrayOutputStream()
                bmp.compress(Bitmap.CompressFormat.JPEG, step.quality, bos)
                val bytes = bos.toByteArray()
                if (smallest == null || bytes.size < smallest.size) smallest = bytes
                if (SubscriptionRequestLogic.fitsInlineBudget(bytes.size)) return bytes
            }
        } finally {
            bmp.recycle()
        }
    }
    return smallest
}

fun hasUriAlphaChannel(ctx: Context, uri: Uri): Boolean {
    val bmp = decodeArgbBitmap(ctx, uri, maxSide = 256) ?: return false
    return try {
        hasTransparency(bmp)
    } finally {
        runCatching { bmp.recycle() }
    }
}

private fun hasTransparency(bmp: Bitmap): Boolean {
    if (!bmp.hasAlpha()) return false
    val stepX = maxOf(1, bmp.width / 20)
    val stepY = maxOf(1, bmp.height / 20)
    for (y in 0 until bmp.height step stepY) {
        for (x in 0 until bmp.width step stepX) {
            if (((bmp.getPixel(x, y) ushr 24) and 0xFF) < 248) return true
        }
    }
    return false
}

suspend fun uploadRawBytesToStorage(
    storagePath: String,
    bytes: ByteArray,
    mimeType: String = "application/octet-stream",
    onProgress: (Float) -> Unit = {}
): Result<String> = runCatching {
    require(bytes.isNotEmpty()) { "الملف فارغ" }
    val ref = com.google.firebase.storage.FirebaseStorage.getInstance().reference.child(storagePath)
    val metadata = com.google.firebase.storage.storageMetadata {
        contentType = mimeType.ifBlank { "application/octet-stream" }
    }
    onProgress(0.05f)
    val task = ref.putBytes(bytes, metadata)
    task.addOnProgressListener { snap ->
        val total = snap.totalByteCount.coerceAtLeast(1L)
        val frac = (snap.bytesTransferred.toFloat() / total.toFloat()).coerceIn(0.05f, 0.94f)
        onProgress(frac)
    }
    task.await()
    onProgress(0.97f)
    val url = ref.downloadUrl.await().toString()
    onProgress(1f)
    url
}

/**
 * Uploads profile media (avatar / cover / group, channel, wallpaper, attachment images) to
 * Firebase Storage and returns the download URL.
 *
 * §5.4 (round 4) removed the base64 fallback on the assumption that Storage
 * would be provisioned. It never was on this project (a Google MANAGED
 * project with no human owner — Storage cannot be enabled), so every
 * avatar/cover save either failed outright (updateProfileImages throws)
 * or silently kept the old photo (updateProfile swallowed the failure) —
 * the owner's r35 report: «الصور لما بغيرها مش بتتغير».
 *
 * r35: Storage is still tried FIRST (a provisioned bucket wins whenever it
 * works), but on failure the compact inline data URL produced by
 * [uriToBase64Smart] is returned instead of throwing — the same
 * representation the rest of the app already stores and renders (chat
 * media, subscription ID documents) and the same one existing photoUrl
 * values already use. The encode is size-capped (~320 KB JPEG / ~260 KB
 * PNG before base64), so the user document stays well under Firestore's
 * 1 MiB limit. A failure is thrown ONLY when the source image cannot be
 * encoded at all — callers surface that as an honest save error.
 */
suspend fun uploadProfileMediaToStorageOrSmallFallback(
    ctx: Context,
    storagePath: String,
    uri: Uri,
    maxSide: Int = 720,
    quality: Int = 84
): String {
    val mime = runCatching { ctx.contentResolver.getType(uri).orEmpty() }.getOrDefault("image/jpeg")
    var storageFailure: Throwable? = null
    var compactDataUrl: String? = null
    val storageUrl = try {
        val compactImage = uriToBase64Smart(ctx, uri, maxSide = maxSide, quality = quality, preserveAlphaIfPng = true)
        val base64Part = compactImage.substringAfter("base64,", "")
        if (base64Part.isNotBlank()) {
            compactDataUrl = compactImage
            val outMime = compactImage.substringAfter("data:", "image/jpeg").substringBefore(";base64", "image/jpeg")
            val rawBytes = Base64.decode(base64Part, Base64.DEFAULT)
            uploadRawBytesToStorage(storagePath, rawBytes, outMime)
                .onFailure { storageFailure = it }
                .getOrNull()
        } else {
            val raw = ctx.contentResolver.openInputStream(uri)?.use { it.readBytes() }
            if (raw != null && raw.isNotEmpty()) {
                uploadRawBytesToStorage(storagePath, raw, mime)
                    .onFailure { storageFailure = it }
                    .getOrNull()
            } else {
                null
            }
        }
    } catch (e: Exception) {
        storageFailure = e
        null
    }
    if (!storageUrl.isNullOrBlank()) return storageUrl

    // r35 inline fallback: Storage is unreachable on this project, but the
    // photo itself encoded fine — store it inline rather than losing the
    // change (or pretending it saved).
    compactDataUrl?.takeIf { it.startsWith("data:image/") }?.let { return it }

    throw (storageFailure ?: IllegalStateException("تعذر رفع الصورة إلى التخزين السحابي"))
}

suspend fun uploadLibraryImageOrDataUrl(
    ctx: Context,
    storagePath: String,
    uri: Uri,
    maxSide: Int = 512
): String {
    return uploadProfileMediaToStorageOrSmallFallback(
        ctx = ctx,
        storagePath = storagePath,
        uri = uri,
        maxSide = maxSide,
        quality = 88
    )
}

/** MIME type for a file extension, or null when the extension is not a known media type. */
internal fun mimeTypeForFileExtension(ext: String): String? = when (ext.lowercase()) {
    "m4a" -> "audio/mp4"
    "mp3" -> "audio/mpeg"
    "aac" -> "audio/aac"
    "wav" -> "audio/wav"
    "ogg", "oga" -> "audio/ogg"
    "opus" -> "audio/opus"
    "mp4", "m4v" -> "video/mp4"
    "mov" -> "video/quicktime"
    "webm" -> "video/webm"
    "3gp" -> "video/3gpp"
    "jpg", "jpeg" -> "image/jpeg"
    "png" -> "image/png"
    "webp" -> "image/webp"
    "gif" -> "image/gif"
    else -> null
}

/**
 * MIME for an upload: the ContentResolver's type when it reports a real one,
 * otherwise derived from the file extension. For `file://` Uris — exactly what
 * the story/voice publish flows pass — getType() returns null, and the old code
 * coerced that to application/octet-stream. The value is baked into the inline
 * fallback's data: URL, and the story player rejected octet-stream payloads
 * outright, so every fallback audio story was unplayable. Never emit
 * application/octet-stream for a known media extension.
 */
internal fun resolveUploadMimeType(ctx: Context, uri: Uri): String {
    val resolved = runCatching { ctx.contentResolver.getType(uri) }.getOrNull().orEmpty()
    if (resolved.isNotBlank() && !resolved.equals("application/octet-stream", ignoreCase = true)) {
        return resolved
    }
    val fileName = (uri.lastPathSegment ?: uri.toString())
        .substringBefore('?')
        .substringBefore('#')
    return mimeTypeForFileExtension(fileName.substringAfterLast('.', ""))
        ?: resolved.ifBlank { "application/octet-stream" }
}

/**
 * Uploads a file to Firebase Storage and returns the download URL.
 *
 * §5.4 (round 4): the base64 inline fallbacks are REMOVED — on Storage failure this returns
 * Result.failure with the real upload exception; a `data:` string is never returned as an
 * upload result.
 *
 * §1.4 (round 4): resumable-upload session hooks. Firebase Storage's putFile is already a
 * resumable upload within the process; [resumeSessionUri] additionally resumes a session
 * persisted from a previous attempt (via the putFile(uri, metadata, sessionUri) overload),
 * and [onSessionUri] is invoked exactly once, as soon as an upload snapshot first exposes a
 * sessionUri, so the caller (outbox) can persist it for a later resume. Both parameters are
 * optional and default to the previous behaviour for existing callers.
 */
suspend fun uploadFileToFirebaseStorage(
    storagePath: String,
    uri: Uri,
    onProgress: (Float) -> Unit = {},
    resumeSessionUri: Uri? = null,
    onSessionUri: (Uri) -> Unit = {}
): Result<String> = runCatching {
    val ctx = FirebaseApp.getInstance().applicationContext
    val mime = resolveUploadMimeType(ctx, uri)
    onProgress(0.05f)
    val storageRef = com.google.firebase.storage.FirebaseStorage.getInstance().reference.child(storagePath)
    val metadata = com.google.firebase.storage.storageMetadata {
        contentType = mime
    }
    val task = if (resumeSessionUri != null) {
        storageRef.putFile(uri, metadata, resumeSessionUri)
    } else {
        storageRef.putFile(uri, metadata)
    }
    var sessionUriDelivered = false
    task.addOnProgressListener { snap ->
        val sessionUri = snap.uploadSessionUri
        if (!sessionUriDelivered && sessionUri != null) {
            sessionUriDelivered = true
            runCatching { onSessionUri(sessionUri) }
        }
        val total = snap.totalByteCount.coerceAtLeast(1L)
        val frac = (snap.bytesTransferred.toFloat() / total.toFloat()).coerceIn(0.06f, 0.94f)
        onProgress(frac)
    }
    task.await()
    onProgress(0.97f)
    val url = storageRef.downloadUrl.await().toString()
    check(url.isNotBlank()) { "فشل رفع الملف إلى التخزين السحابي" }
    onProgress(1f)
    url
}

fun uriToBase64Audio(ctx: Context, uri: Uri, maxBytes: Int = 450_000): String? {
    val bytes = ctx.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: return null
    if (bytes.isEmpty() || bytes.size > maxBytes) return null
    return "data:audio/mp4;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)
}
