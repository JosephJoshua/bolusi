package expo.modules.textreader

import android.net.Uri
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.Text
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// Reads the printed text in a photo on this device (ML Kit's bundled Latin model), for the IMEI
// printed on a phone box. Lines come back in reading order: rows from the top, each left to right.
class TextReaderModule : Module() {
  private val recognizer by lazy { TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS) }

  override fun definition() = ModuleDefinition {
    Name("TextReader")

    AsyncFunction("readLines") { uri: String, promise: Promise ->
      val context = appContext.reactContext
      if (context == null) {
        promise.reject(CodedException("NO_CONTEXT", "The app is not ready to read text", null))
        return@AsyncFunction
      }
      val image = try {
        // fromFilePath reads the photo's EXIF orientation, so a phone held sideways still reads.
        InputImage.fromFilePath(context, Uri.parse(uri))
      } catch (error: Exception) {
        promise.reject(CodedException("UNREADABLE_IMAGE", error.message ?: "The photo could not be opened", error))
        return@AsyncFunction
      }
      recognizer.process(image)
        .addOnSuccessListener { text -> promise.resolve(inReadingOrder(text)) }
        .addOnFailureListener { error ->
          promise.reject(CodedException("READ_FAILED", error.message ?: "The text could not be read", error))
        }
    }

    OnDestroy {
      recognizer.close()
    }
  }

  // ML Kit's block order is not promised to run top to bottom. Lines are sorted by their top edge,
  // a line whose middle sits within half a line of a row's first line joins that row, and each
  // row reads left to right.
  private fun inReadingOrder(text: Text): List<String> {
    val lines = text.textBlocks.flatMap { it.lines }.filter { it.boundingBox != null }
    val rows = mutableListOf<MutableList<Text.Line>>()
    for (line in lines.sortedBy { it.boundingBox!!.top }) {
      val box = line.boundingBox!!
      val row = rows.lastOrNull()
      val first = row?.first()?.boundingBox
      if (row != null && first != null && box.centerY() - first.centerY() < first.height() / 2) {
        row.add(line)
      } else {
        rows.add(mutableListOf(line))
      }
    }
    return rows.flatMap { row -> row.sortedBy { it.boundingBox!!.left }.map { it.text } }
  }
}
