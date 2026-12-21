import ExpoModulesCore
import ImageIO
import Vision

// Reads the printed text in a photo on this device (Apple Vision), for the IMEI printed on a phone
// box. Lines come back in reading order: rows from the top, each left to right.
public class TextReaderModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TextReader")

    AsyncFunction("readLines") { (uri: URL, promise: Promise) in
      guard let source = CGImageSourceCreateWithURL(uri as CFURL, nil),
            let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
        promise.reject("UNREADABLE_IMAGE", "The photo could not be opened")
        return
      }
      // The photo's own orientation, so a phone held sideways still reads.
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
      let raw = (properties?[kCGImagePropertyOrientation] as? UInt32) ?? 1
      let orientation = CGImagePropertyOrientation(rawValue: raw) ?? .up

      DispatchQueue.global(qos: .userInitiated).async {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        // Digits are not words: correction would "fix" them toward dictionary words.
        request.usesLanguageCorrection = false
        do {
          // Results are read after perform returns, so the promise is settled exactly once.
          try VNImageRequestHandler(cgImage: image, orientation: orientation, options: [:]).perform([request])
          promise.resolve(TextReaderModule.inReadingOrder(request.results ?? []))
        } catch {
          promise.reject("READ_FAILED", error.localizedDescription)
        }
      }
    }
  }

  // Vision's boxes are normalized with the origin at the bottom left. Lines are sorted from the top,
  // a line whose middle sits within half a line of a row's first line joins that row, and each row
  // reads left to right.
  static func inReadingOrder(_ observations: [VNRecognizedTextObservation]) -> [String] {
    var rows: [[VNRecognizedTextObservation]] = []
    for line in observations.sorted(by: { $0.boundingBox.maxY > $1.boundingBox.maxY }) {
      if let first = rows.last?.first,
         first.boundingBox.midY - line.boundingBox.midY < first.boundingBox.height / 2 {
        rows[rows.count - 1].append(line)
      } else {
        rows.append([line])
      }
    }
    return rows.flatMap { row in
      row.sorted(by: { $0.boundingBox.minX < $1.boundingBox.minX })
        .compactMap { $0.topCandidates(1).first?.string }
    }
  }
}
