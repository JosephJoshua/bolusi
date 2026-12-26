package expo.modules.sentfiles

import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.core.content.FileProvider
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.IOException

// Hands a file sent in the chat to the phone: opened in the app that opens its kind, or kept in the
// gallery or in Download. And reads what another app shared in (SharedIntent.kt).
class SentFilesModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("SentFiles")

    // "opened", or "noApp" where no app opens such a file.
    AsyncFunction("open") { uri: String, mime: String ->
      val shared = FileProvider.getUriForFile(
        context,
        "${context.packageName}.SentFilesProvider",
        File(requireNotNull(Uri.parse(uri).path))
      )
      val activity = appContext.currentActivity ?: throw Exceptions.MissingActivity()
      // Few apps say they open CSV; those that open text do.
      val kinds = if (mime == "text/csv") listOf(mime, "text/plain") else listOf(mime)
      for (kind in kinds) {
        try {
          activity.startActivity(
            Intent(Intent.ACTION_VIEW)
              .setDataAndType(shared, kind)
              .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          )
          return@AsyncFunction "opened"
        } catch (_: ActivityNotFoundException) {
          continue
        }
      }
      return@AsyncFunction "noApp"
    }.runOnQueue(Queues.MAIN)

    // "gallery" or "downloads", or "unsupported" before Android 10, where writing there needs
    // leave to read everything the phone holds.
    AsyncFunction("save") { uri: String, name: String, mime: String ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return@AsyncFunction "unsupported"
      val volume = MediaStore.VOLUME_EXTERNAL_PRIMARY
      val (collection, folder) = when {
        mime.startsWith("image/") ->
          MediaStore.Images.Media.getContentUri(volume) to "${Environment.DIRECTORY_PICTURES}/Bolusi"
        mime.startsWith("video/") ->
          MediaStore.Video.Media.getContentUri(volume) to "${Environment.DIRECTORY_MOVIES}/Bolusi"
        else ->
          MediaStore.Downloads.getContentUri(volume) to Environment.DIRECTORY_DOWNLOADS
      }
      val resolver = context.contentResolver
      val values = ContentValues().apply {
        put(MediaStore.MediaColumns.DISPLAY_NAME, name)
        put(MediaStore.MediaColumns.MIME_TYPE, mime)
        put(MediaStore.MediaColumns.RELATIVE_PATH, folder)
        put(MediaStore.MediaColumns.IS_PENDING, 1)
      }
      val kept = resolver.insert(collection, values) ?: throw IOException("No place to save to")
      try {
        val out = resolver.openOutputStream(kept) ?: throw IOException("No place to save to")
        out.use { to -> File(requireNotNull(Uri.parse(uri).path)).inputStream().use { it.copyTo(to) } }
        resolver.update(
          kept,
          ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) },
          null,
          null
        )
      } catch (error: Exception) {
        // Half a file is worse than none.
        resolver.delete(kept, null, null)
        throw error
      }
      return@AsyncFunction if (folder == Environment.DIRECTORY_DOWNLOADS) "downloads" else "gallery"
    }

    // A share waits to be taken.
    Function("hasShare") { SharedIntent.waiting != null }

    // The words and the addresses of what was shared, once; null where nothing waits. On the main
    // thread, where a share arrives, so one being handed over is whole.
    AsyncFunction("takeShare") {
      val intent = SharedIntent.waiting ?: return@AsyncFunction null
      SharedIntent.waiting = null
      val parts = SharedParts(intent)
      return@AsyncFunction mapOf(
        "text" to parts.text,
        "uris" to parts.uris.map { it.toString() }
      )
    }.runOnQueue(Queues.MAIN)

    // What the app it came from says of a shared file; null for one that may not be read.
    AsyncFunction("aboutShared") { uri: String ->
      val from = Uri.parse(uri)
      val reader = SharedReader(context)
      if (!reader.mayRead(from)) return@AsyncFunction null
      return@AsyncFunction mapOf("name" to reader.nameOf(from), "mime" to reader.typeOf(from))
    }

    // Copies a shared file into the app; false, with nothing copied, where it holds more than `most`.
    AsyncFunction("copyShared") { uri: String, to: String, most: Double ->
      SharedReader(context).copy(
        Uri.parse(uri),
        File(requireNotNull(Uri.parse(to).path)),
        most.toLong()
      )
    }
  }
}
