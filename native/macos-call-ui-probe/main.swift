// Read-only recorder of the call UI on this Mac, used to write the Answer and
// End controls for a macOS release nobody here has. It presses and types
// nothing. It reads the screen several independent ways, so one that stays
// empty (as Accessibility did on macOS 27) still leaves the others:
//   windows  every on-screen window, its owner and frame
//   ax       the Accessibility tree of each call process, with frames
//   hit      what answers a point-by-point probe, as VoiceOver asks
//   ocr      text read from pictures of the banner corner and call windows
//   audio    which processes record or play, and the default devices
// Digit runs are masked. Each way is printed only when it changes.
//
//   cortex-call-ui-probe --seconds 45

import AppKit
import ApplicationServices
import CoreAudio
import Vision

let arguments = Array(CommandLine.arguments.dropFirst())
let seconds = arguments.count == 2 && arguments[0] == "--seconds" ? min(max(Double(arguments[1]) ?? 45, 1), 180) : 45
let started = Date()
let ownPid = ProcessInfo.processInfo.processIdentifier

/// Bundles (matched as lowercase fragments) that can draw or control a call.
let callBundles = ["facetime", "mobilephone", "notificationcenter", "controlcenter", "telephony",
                   "incallservice", "callservices", "spotlight", "campo", "siri", "usernotification"]

/// For text read from the screen only; frames and sizes stay readable.
func masked(_ text: String) -> String {
  text.replacingOccurrences(of: "\\+?[0-9](?:[ ().-]?[0-9]){4,}", with: "#####", options: .regularExpression)
    .replacingOccurrences(of: "\n", with: " ")
}
func elapsed() -> String { String(format: "%5.1fs", Date().timeIntervalSince(started)) }

var last: [String: String] = [:]
func emit(_ section: String, _ body: String) {
  if last[section] == body { return }
  last[section] = body
  print("\n=== [\(elapsed())] \(section)\n\(body.isEmpty ? "(nothing)" : body)")
  fflush(stdout)
}

func bundle(of pid: pid_t) -> String { NSRunningApplication(processIdentifier: pid)?.bundleIdentifier ?? "?" }
func isCallBundle(_ name: String) -> Bool { callBundles.contains { name.lowercased().contains($0) } }

struct Window { let id: CGWindowID; let pid: pid_t; let bundle: String; let line: String; let frame: CGRect }

func windows() -> [Window] {
  let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
  return list.compactMap { info in
    guard let id = info[kCGWindowNumber as String] as? CGWindowID,
          let pid = info[kCGWindowOwnerPID as String] as? pid_t,
          let bounds = info[kCGWindowBounds as String] as? [String: CGFloat] else { return nil }
    let frame = CGRect(x: bounds["X"] ?? 0, y: bounds["Y"] ?? 0, width: bounds["Width"] ?? 0, height: bounds["Height"] ?? 0)
    let name = bundle(of: pid)
    var line = "\(info[kCGWindowOwnerName as String] as? String ?? "?") [\(name)] layer=\(info[kCGWindowLayer as String] as? Int ?? 0)"
    line += " frame=\(Int(frame.minX)),\(Int(frame.minY)) \(Int(frame.width))x\(Int(frame.height))"
    if isCallBundle(name), let title = info[kCGWindowName as String] as? String, !title.isEmpty { line += " name=\(masked(title))" }
    return Window(id: id, pid: pid, bundle: name, line: line, frame: frame)
  }
}

// MARK: Accessibility

func attribute(_ element: AXUIElement, _ name: String) -> AnyObject? {
  var value: AnyObject?
  return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
}

func describe(_ element: AXUIElement) -> String {
  var parts = [attribute(element, kAXRoleAttribute) as? String ?? "?"]
  for (label, name) in [("subrole", kAXSubroleAttribute), ("title", kAXTitleAttribute),
                        ("desc", kAXDescriptionAttribute), ("id", kAXIdentifierAttribute),
                        ("help", kAXHelpAttribute), ("value", kAXValueAttribute)] {
    if let text = attribute(element, name) as? String, !text.isEmpty { parts.append("\(label)=\"\(masked(text).prefix(60))\"") }
  }
  var point = CGPoint.zero
  var size = CGSize.zero
  if let position = attribute(element, kAXPositionAttribute), let extent = attribute(element, kAXSizeAttribute) {
    AXValueGetValue(position as! AXValue, .cgPoint, &point)
    AXValueGetValue(extent as! AXValue, .cgSize, &size)
    parts.append("at=\(Int(point.x)),\(Int(point.y)) \(Int(size.width))x\(Int(size.height))")
  }
  if attribute(element, kAXEnabledAttribute) as? Bool == false { parts.append("disabled") }
  var actions: CFArray?
  AXUIElementCopyActionNames(element, &actions)
  if let names = actions as? [String], !names.isEmpty { parts.append("actions=\(names.joined(separator: ","))") }
  return parts.joined(separator: " ")
}

func tree(_ element: AXUIElement, _ depth: Int, _ text: inout String, _ count: inout Int) {
  if count >= 900 || depth > 30 { return }
  count += 1
  text += String(repeating: " ", count: depth) + describe(element) + "\n"
  // Menu items are listed without opening the menu, which shows the Video menu.
  for child in (attribute(element, kAXChildrenAttribute) as? [AXUIElement] ?? []).prefix(80) {
    tree(child, depth + 1, &text, &count)
  }
}

func accessibilityTrees(_ pids: [pid_t: String]) {
  for (pid, name) in pids {
    let application = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(application, 1)
    // Asks an app that builds its tree lazily to build it.
    AXUIElementSetAttributeValue(application, "AXManualAccessibility" as CFString, kCFBooleanTrue)
    var roots: [AXUIElement] = []
    for key in [kAXWindowsAttribute, kAXChildrenAttribute, "AXExtrasMenuBar", kAXMenuBarAttribute] {
      // The system menu bar of a windowless agent holds nothing about a call.
      if key == kAXMenuBarAttribute && !name.lowercased().contains("facetime") && !name.contains("mobilephone") { continue }
      let value = attribute(application, key)
      let found = (value as? [AXUIElement]) ?? (value.map { CFGetTypeID($0) == AXUIElementGetTypeID() ? [$0 as! AXUIElement] : [] } ?? [])
      for element in found where !roots.contains(where: { CFEqual($0, element) }) { roots.append(element) }
    }
    var text = ""
    var count = 0
    roots.forEach { tree($0, 1, &text, &count) }
    emit("ax \(name)", text)
  }
}

func hitTest(_ areas: [CGRect]) {
  let system = AXUIElementCreateSystemWide()
  AXUIElementSetMessagingTimeout(system, 0.5)
  var lines = Set<String>()
  for area in areas {
    for y in stride(from: area.minY + 6, to: area.maxY, by: 12) {
      for x in stride(from: area.minX + 6, to: area.maxX, by: 14) {
        var found: AXUIElement?
        guard AXUIElementCopyElementAtPosition(system, Float(x), Float(y), &found) == .success,
              let element = found else { continue }
        var pid: pid_t = 0
        AXUIElementGetPid(element, &pid)
        let name = bundle(of: pid)
        if isCallBundle(name) { lines.insert("\(name) \(describe(element))") }
      }
    }
  }
  emit("hit", lines.sorted().joined(separator: "\n"))
}

// MARK: Text read from pictures

struct Picture { let label: String; let at: String; let origin: CGPoint; let file: URL }
// Recognition can take far longer than a ring, so pictures are only taken while
// recording and read afterwards. They never leave this Mac and are deleted.
let pictureFolder = FileManager.default.temporaryDirectory.appendingPathComponent("cortex-probe-\(UUID().uuidString)")
var pictures: [Picture] = []
var lastPicture: [String: Data] = [:]
var lastTaken: [String: Date] = [:]

func photograph(_ label: String, _ options: [String], origin: CGPoint) {
  // A call timer changes every second; one picture per place every 3 s is enough.
  if pictures.count >= 80 || Date().timeIntervalSince(lastTaken[label] ?? .distantPast) < 3 { return }
  lastTaken[label] = Date()
  try? FileManager.default.createDirectory(at: pictureFolder, withIntermediateDirectories: true,
                                           attributes: [.posixPermissions: 0o700])
  let file = pictureFolder.appendingPathComponent("\(pictures.count).png")
  let capture = Process()
  capture.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
  capture.arguments = ["-x", "-o"] + options + [file.path]
  capture.standardError = FileHandle.nullDevice
  guard (try? capture.run()) != nil else { return }
  capture.waitUntilExit()
  guard let data = try? Data(contentsOf: file) else { return }
  if lastPicture[label] == data { try? FileManager.default.removeItem(at: file); return }
  lastPicture[label] = data
  pictures.append(Picture(label: label, at: elapsed(), origin: origin, file: file))
}

func recognize(_ shot: Picture) -> [String] {
  guard let source = CGImageSourceCreateWithURL(shot.file as CFURL, nil),
        let picture = CGImageSourceCreateImageAtIndex(source, 0, nil) else { return [] }
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.usesLanguageCorrection = false
  let supported = (try? request.supportedRecognitionLanguages()) ?? []
  let languages = ["vi-VT", "en-US", "fr-FR"].filter { supported.contains($0) }
  if !languages.isEmpty { request.recognitionLanguages = languages }
  guard (try? VNImageRequestHandler(cgImage: picture).perform([request])) != nil else { return [] }
  // Positions are screen points, the same space as the frames above.
  let scale = NSScreen.screens.first?.backingScaleFactor ?? 2
  let width = CGFloat(picture.width) / scale
  let height = CGFloat(picture.height) / scale
  return (request.results ?? []).compactMap { observation in
    guard let best = observation.topCandidates(1).first else { return nil }
    let box = observation.boundingBox
    return "\"\(masked(best.string))\" at=\(Int(shot.origin.x + box.minX * width)),\(Int(shot.origin.y + (1 - box.maxY) * height))"
      + " \(Int(box.width * width))x\(Int(box.height * height))"
  }
}

// MARK: Audio

func address(_ selector: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
  AudioObjectPropertyAddress(mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal,
                             mElement: kAudioObjectPropertyElementMain)
}
let audioSystem = AudioObjectID(kAudioObjectSystemObject)

func text(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector) -> String {
  var property = address(selector)
  var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
  var value: Unmanaged<CFString>?
  guard AudioObjectGetPropertyData(object, &property, 0, nil, &size, &value) == noErr else { return "?" }
  return value?.takeRetainedValue() as String? ?? "?"
}
func number(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector) -> UInt32 {
  var property = address(selector)
  var value: UInt32 = 0
  var size = UInt32(MemoryLayout<UInt32>.size)
  return AudioObjectGetPropertyData(object, &property, 0, nil, &size, &value) == noErr ? value : 0
}

func audio() {
  var lines = [("input", kAudioHardwarePropertyDefaultInputDevice), ("output", kAudioHardwarePropertyDefaultOutputDevice)]
    .map { "default \($0.0): \(text(number(audioSystem, $0.1), kAudioObjectPropertyName))" }
  if #available(macOS 14.2, *) {
    var property = address(kAudioHardwarePropertyProcessObjectList)
    var size: UInt32 = 0
    AudioObjectGetPropertyDataSize(audioSystem, &property, 0, nil, &size)
    var processes = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
    AudioObjectGetPropertyData(audioSystem, &property, 0, nil, &size, &processes)
    lines += processes.compactMap { process in
      let records = number(process, kAudioProcessPropertyIsRunningInput)
      let plays = number(process, kAudioProcessPropertyIsRunningOutput)
      return records + plays == 0 ? nil : "\(text(process, kAudioProcessPropertyBundleID)) in=\(records) out=\(plays)"
    }.sorted()
  } else {
    lines.append("process list needs macOS 14.2")
  }
  emit("audio", lines.joined(separator: "\n"))
}

// MARK: Run

let trusted = AXIsProcessTrusted()
let canSee = CGPreflightScreenCaptureAccess()
if !canSee { CGRequestScreenCaptureAccess() }
let screen = CGDisplayBounds(CGMainDisplayID())
print("macOS \(ProcessInfo.processInfo.operatingSystemVersionString)")
print("screen \(Int(screen.width))x\(Int(screen.height)) scale \(NSScreen.screens.first?.backingScaleFactor ?? 0)")
print("language \(Locale.preferredLanguages.prefix(3).joined(separator: ", "))")
print("accessibility \(trusted)  screen_recording \(canSee)")

let atStart = Set(windows().map { $0.id })
// Starts under the menu bar, whose clock would make every picture differ.
let corner = CGRect(x: screen.maxX - 520, y: screen.minY + 30, width: 520, height: 260)
repeat {
  let visible = windows().filter { $0.pid != ownPid }
  emit("windows", visible.map { $0.line }.sorted().joined(separator: "\n"))
  audio()

  var pids: [pid_t: String] = [:]
  for app in NSWorkspace.shared.runningApplications where isCallBundle(app.bundleIdentifier ?? "") {
    pids[app.processIdentifier] = app.bundleIdentifier
  }
  // A window that appeared during the capture may belong to something unlisted.
  let fresh = visible.filter { !atStart.contains($0.id) && $0.frame.width > 120 && $0.frame.height > 40 }
  for window in fresh { pids[window.pid] = window.bundle }
  if trusted {
    accessibilityTrees(pids)
    let small = fresh.map { $0.frame }.filter { $0.width < 900 && $0.height < 700 }
    hitTest([corner] + small)
  }
  if canSee {
    let area = "\(Int(corner.minX)),\(Int(corner.minY)),\(Int(corner.width)),\(Int(corner.height))"
    photograph("corner", ["-R", area], origin: corner.origin)
    for window in visible where window.frame.width > 150 && window.frame.height > 80
      && ["facetime", "mobilephone", "spotlight", "campo"].contains(where: { window.bundle.lowercased().contains($0) }) {
      photograph("window \(window.bundle) #\(window.id)", ["-l", "\(window.id)"], origin: window.frame.origin)
    }
  }
  Thread.sleep(forTimeInterval: 0.7)
} while Date().timeIntervalSince(started) < seconds
print("\n=== [\(elapsed())] recording done; reading \(pictures.count) pictures")
fflush(stdout)
var read = [[String]](repeating: [], count: pictures.count)
let lock = NSLock()
DispatchQueue.concurrentPerform(iterations: pictures.count) { index in
  let lines = recognize(pictures[index])
  lock.lock()
  read[index] = lines
  lock.unlock()
}
for (shot, lines) in zip(pictures, read) {
  print("\n=== ocr \(shot.label) taken at \(shot.at)")
  print(lines.isEmpty ? "(nothing)" : lines.joined(separator: "\n"))
}
try? FileManager.default.removeItem(at: pictureFolder)
print("\n=== end")
