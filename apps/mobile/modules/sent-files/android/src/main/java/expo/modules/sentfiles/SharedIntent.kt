package expo.modules.sentfiles

import android.app.Activity
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import expo.modules.core.interfaces.ReactActivityLifecycleListener
import java.io.File
import java.io.IOException
import java.security.MessageDigest

/** What another app shared in, from when it arrives until the app takes it. */
object SharedIntent {
  @Volatile
  var waiting: Intent? = null
}

/** The words and the addresses of the files of a share, as its sender put them. */
class SharedParts(intent: Intent) {
  val text: String? = runCatching { intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString() }.getOrNull()

  // A sender gives one file or a list of them, whichever action it names.
  @Suppress("DEPRECATION")
  val uris: List<Uri> =
    runCatching { intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)?.filterNotNull() }.getOrNull()
      ?: listOfNotNull(runCatching { intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM) }.getOrNull())
}

/** Hears each share once: the one that opens the app, and each one after it. */
class SharedIntentListener : ReactActivityLifecycleListener {
  override fun onCreate(activity: Activity?, savedInstanceState: Bundle?) {
    val intent = activity?.intent ?: return
    if (!isShare(intent)) return
    // Android hands the same intent over again when the app is opened from Recents, and when it had
    // stopped the app in the background: neither is a new share.
    if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
    val launch = "${activity.taskId}:${markOf(intent)}"
    val known = remembered(activity)
    if (known.getString(LAUNCH, null) == launch) return
    known.edit().putString(LAUNCH, launch).apply()
    SharedIntent.waiting = Intent(intent)
  }

  override fun onNewIntent(intent: Intent?): Boolean {
    if (intent != null && isShare(intent)) SharedIntent.waiting = Intent(intent)
    return false
  }

  override fun onDestroy(activity: Activity?) {
    // Closed by the person: the same file shared again is a new share.
    if (activity?.isFinishing == true) remembered(activity).edit().remove(LAUNCH).apply()
  }

  private fun remembered(context: Context) =
    context.getSharedPreferences("bolusi.shared-in", Context.MODE_PRIVATE)

  /** expo-sharing turns the intent that opened the app into a view of its own address. */
  private fun isShare(intent: Intent): Boolean = when (intent.action) {
    Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE -> true
    Intent.ACTION_VIEW -> intent.data?.host == "expo-sharing"
    else -> false
  }

  private fun markOf(intent: Intent): String {
    val parts = SharedParts(intent)
    return MessageDigest.getInstance("SHA-256")
      .digest("${parts.uris}\n${parts.text}".toByteArray())
      .joinToString("") { "%02x".format(it) }
  }

  private companion object {
    const val LAUNCH = "launch"
  }
}

/** Reads what another app shared, and never this app's own files. */
class SharedReader(private val context: Context) {
  /**
   * Whether the address may be read: a `content` one that is not of a provider of this app, by which
   * another app would have it send its own database. Android drops the user id before an `@`.
   */
  fun mayRead(uri: Uri): Boolean {
    if (uri.scheme != ContentResolver.SCHEME_CONTENT) return false
    val authority = uri.authority?.substringAfterLast('@') ?: return false
    val own = context.packageName
    // Null for a provider of an app this one may not see, which is then not its own.
    val owner = context.packageManager.resolveContentProvider(authority, 0)?.packageName
    return owner != own && authority != own && !authority.startsWith("$own.")
  }

  fun nameOf(uri: Uri): String? = runCatching {
    context.contentResolver
      .query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
      ?.use { row -> if (row.moveToFirst()) row.getString(0) else null }
  }.getOrNull()

  fun typeOf(uri: Uri): String? = runCatching { context.contentResolver.getType(uri) }.getOrNull()

  /** Copies at most `most` bytes; false, with nothing left behind, where the file holds more. */
  fun copy(uri: Uri, to: File, most: Long): Boolean {
    if (!mayRead(uri)) throw SecurityException("Not a file another app shared")
    var whole = false
    try {
      val source = context.contentResolver.openInputStream(uri) ?: throw IOException("Nothing to read")
      source.use { from ->
        to.outputStream().use { out ->
          val part = ByteArray(64 * 1024)
          var size = 0L
          while (true) {
            val read = from.read(part)
            if (read < 0) break
            size += read
            if (size > most) return false
            out.write(part, 0, read)
          }
        }
      }
      whole = true
      return true
    } finally {
      if (!whole) to.delete()
    }
  }
}
