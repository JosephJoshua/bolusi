import AVFoundation
import ExpoModulesCore
import Photos
import QuickLook
import UIKit

// Hands a file sent in the chat to the phone: shown in Quick Look, or kept in Photos (a photo or a
// video) or where the person says in Files (a document).
public class SentFilesModule: Module {
  // UIKit keeps only weak references to these while their sheet is up.
  private var preview: PreviewSource?
  private var export: ExportAnswer?
  private weak var sheet: UIViewController?

  public func definition() -> ModuleDefinition {
    Name("SentFiles")

    // "opened", or "noApp" where Quick Look cannot show such a file.
    AsyncFunction("open") { (uri: URL, _: String, promise: Promise) in
      guard QLPreviewController.canPreview(uri as NSURL) else {
        promise.resolve("noApp")
        return
      }
      guard let from = self.appContext?.utilities?.currentViewController() else {
        promise.reject("NO_SCREEN", "The app is not on screen")
        return
      }
      let source = PreviewSource(uri)
      self.preview = source
      let sheet = QLPreviewController()
      sheet.dataSource = source
      self.sheet = sheet
      from.present(sheet, animated: true) { promise.resolve("opened") }
    }.runOnQueue(.main)

    // Takes away the sheet still up: the app's lock is drawn beneath it.
    // That is the viewer or the save sheet, else the share sheet, which expo-sharing puts up.
    AsyncFunction("close") {
      var up = self.sheet ?? self.appContext?.utilities?.currentViewController()
      if self.sheet == nil {
        while let one = up, !(one is UIActivityViewController) { up = one.presentingViewController }
      }
      self.sheet = nil
      self.export?.leave()
      up?.presentingViewController?.dismiss(animated: false)
    }.runOnQueue(.main)

    // "gallery", "denied", "place" or "cancelled".
    AsyncFunction("save") { (uri: URL, _: String, mime: String, promise: Promise) in
      if mime.hasPrefix("image/") || mime.hasPrefix("video/") {
        self.keepInPhotos(uri, isVideo: mime.hasPrefix("video/"), promise)
        return
      }
      guard let from = self.appContext?.utilities?.currentViewController() else {
        promise.reject("NO_SCREEN", "The app is not on screen")
        return
      }
      let answer = ExportAnswer { [weak self] outcome in
        promise.resolve(outcome)
        self?.export = nil
      }
      self.export = answer
      let sheet = UIDocumentPickerViewController(forExporting: [uri], asCopy: true)
      sheet.delegate = answer
      self.sheet = sheet
      from.present(sheet, animated: true)
    }.runOnQueue(.main)

    // A clip shared from this iPhone (often HEVC in a MOV) written as the MP4 of H.264 and 720p that
    // the chat's own picker hands over. Rejects where this iPhone cannot.
    AsyncFunction("toMp4") { (uri: URL, to: URL, promise: Promise) in
      guard let export = AVAssetExportSession(
        asset: AVURLAsset(url: uri),
        presetName: AVAssetExportPreset1280x720
      ), export.supportedFileTypes.contains(.mp4) else {
        promise.reject("NOT_CONVERTED", "This clip cannot be written as MP4")
        return
      }
      export.outputFileType = .mp4
      export.outputURL = to
      export.shouldOptimizeForNetworkUse = true
      export.exportAsynchronously {
        if export.status == .completed {
          promise.resolve(nil)
        } else {
          try? FileManager.default.removeItem(at: to)
          promise.reject("NOT_CONVERTED", export.error?.localizedDescription ?? "Not converted")
        }
      }
    }
  }

  private func keepInPhotos(_ uri: URL, isVideo: Bool, _ promise: Promise) {
    PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
      guard status == .authorized || status == .limited else {
        promise.resolve("denied")
        return
      }
      PHPhotoLibrary.shared().performChanges({
        if isVideo {
          PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: uri)
        } else {
          PHAssetChangeRequest.creationRequestForAssetFromImage(atFileURL: uri)
        }
      }, completionHandler: { done, error in
        if done {
          promise.resolve("gallery")
        } else {
          promise.reject("SAVE_FAILED", error?.localizedDescription ?? "Photos did not take it")
        }
      })
    }
  }
}

private class PreviewSource: NSObject, QLPreviewControllerDataSource {
  private let uri: URL

  init(_ uri: URL) {
    self.uri = uri
  }

  func numberOfPreviewItems(in controller: QLPreviewController) -> Int {
    1
  }

  func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
    uri as NSURL
  }
}

private class ExportAnswer: NSObject, UIDocumentPickerDelegate {
  private let done: (String) -> Void

  init(_ done: @escaping (String) -> Void) {
    self.done = done
  }

  /// Closed for the person: the sheet itself then tells nobody.
  func leave() {
    done("cancelled")
  }

  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    done("place")
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    done("cancelled")
  }
}
