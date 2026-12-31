// Reads the text of the incoming-call banner, which macOS 27 does not expose to
// Accessibility. It photographs only the top-right corner of the main display,
// recognises the text on this Mac with Vision, deletes the picture, and prints
// one JSON line per piece of text with its position (top-left origin, 0...1).
//
//   cortex-banner-text                 the live banner corner
//   cortex-banner-text --file IMAGE    an existing picture, for testing

import AppKit
import Vision

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(1)
}

func captureCorner() -> CGImage {
  guard CGPreflightScreenCaptureAccess() else {
    CGRequestScreenCaptureAccess()
    fail("screen_recording_required")
  }
  let screen = CGDisplayBounds(CGMainDisplayID())
  let file = FileManager.default.temporaryDirectory.appendingPathComponent("cortex-banner-\(UUID().uuidString).png")
  defer { try? FileManager.default.removeItem(at: file) }
  let capture = Process()
  capture.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
  capture.arguments = ["-x", "-R", "\(Int(screen.maxX) - 480),\(Int(screen.minY)),480,220", file.path]
  do { try capture.run() } catch { fail("capture_failed") }
  capture.waitUntilExit()
  return image(at: file)
}

func image(at url: URL) -> CGImage {
  guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
        let picture = CGImageSourceCreateImageAtIndex(source, 0, nil) else { fail("capture_failed") }
  return picture
}

let arguments = Array(CommandLine.arguments.dropFirst())
let picture = arguments.count == 2 && arguments[0] == "--file"
  ? image(at: URL(fileURLWithPath: arguments[1])) : captureCorner()

let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
// Names are not dictionary words.
request.usesLanguageCorrection = false
let wanted = ["vi-VT", "en-US", "fr-FR"]
let supported = (try? request.supportedRecognitionLanguages()) ?? []
let languages = wanted.filter { supported.contains($0) }
if !languages.isEmpty { request.recognitionLanguages = languages }
do { try VNImageRequestHandler(cgImage: picture).perform([request]) } catch { fail("recognition_failed") }

for observation in request.results ?? [] {
  guard let best = observation.topCandidates(1).first else { continue }
  let box = observation.boundingBox
  let line: [String: Any] = ["text": best.string, "x": box.minX, "y": 1 - box.maxY, "w": box.width, "h": box.height]
  if let data = try? JSONSerialization.data(withJSONObject: line) {
    print(String(decoding: data, as: UTF8.self))
  }
}
