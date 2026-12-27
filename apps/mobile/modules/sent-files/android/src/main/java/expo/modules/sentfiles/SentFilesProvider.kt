package expo.modules.sentfiles

import androidx.core.content.FileProvider

// A class of its own, so its authority never meets another library's FileProvider.
class SentFilesProvider : FileProvider()
