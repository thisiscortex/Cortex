import AppKit

// Persistent Skydive-style on-screen caption daemon.
// Usage:
//   caption-daemon show "text"   — display (replaces current), start daemon if needed
//   caption-daemon hide          — hide the caption
//   caption-daemon daemon        — run the display loop (started automatically)
// The caption stays on screen until a new `show` replaces it, `hide` clears
// it, or the user presses Esc (global key monitor, best-effort: needs Input
// Monitoring permission; without it, show/hide still work).
let dir = "/private/tmp/caption-daemon"
let cmdFile = dir + "/cmd.txt"
let pidFile = dir + "/pid.txt"

func writeCmd(_ s: String) {
  try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
  try? (s + "\n").write(toFile: cmdFile, atomically: true, encoding: .utf8)
}
func readCmd() -> String { (try? String(contentsOfFile: cmdFile, encoding: .utf8)) ?? "" }
func daemonAlive() -> Bool {
  guard let t = try? String(contentsOfFile: pidFile, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines),
        let pid = Int32(t) else { return false }
  return kill(pid, 0) == 0
}
func ensureDaemon(bin: String) {
  if daemonAlive() { return }
  let p = Process()
  p.executableURL = URL(fileURLWithPath: bin)
  p.arguments = ["daemon"]
  p.standardOutput = FileHandle.nullDevice
  p.standardError = FileHandle.nullDevice
  try? p.run()
  for _ in 0..<20 {
    if daemonAlive() { break }
    Thread.sleep(forTimeInterval: 0.1)
  }
}

let args = Array(CommandLine.arguments.dropFirst())
let mode = args.first ?? ""
let bin = CommandLine.arguments[0]

if mode == "show" {
  ensureDaemon(bin: bin)
  writeCmd("SHOW\t" + (args.dropFirst().first ?? ""))
} else if mode == "hide" {
  writeCmd("HIDE")
} else if mode == "daemon" {
  try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
  try? "\(ProcessInfo.processInfo.processIdentifier)\n".write(toFile: pidFile, atomically: true, encoding: .utf8)
  if readCmd().isEmpty { writeCmd("HIDE") }

  let app = NSApplication.shared
  app.setActivationPolicy(.accessory)
  let frame = NSScreen.main?.frame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)

  let label = NSTextField(labelWithString: "")
  label.font = NSFont.systemFont(ofSize: 28, weight: .semibold)
  label.textColor = .white
  label.alignment = .center
  label.backgroundColor = .clear
  label.isBordered = false

  let box = NSBox()
  box.boxType = .custom
  box.fillColor = NSColor.black.withAlphaComponent(0.72)
  box.cornerRadius = 14
  box.borderWidth = 0
  box.addSubview(label)

  let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 600, height: 80),
                      styleMask: [.borderless, .nonactivatingPanel],
                      backing: .buffered, defer: false)
  panel.isOpaque = false
  panel.backgroundColor = .clear
  panel.hasShadow = false
  panel.ignoresMouseEvents = true
  panel.level = .screenSaver
  panel.collectionBehavior = [.canJoinAllSpaces, .stationary]
  panel.contentView?.addSubview(box)

  func layout(for text: String) {
    label.stringValue = text
    let ls = label.intrinsicContentSize
    let padX: CGFloat = 56, padY: CGFloat = 28
    let w = max(200, ls.width + padX), h = ls.height + padY
    label.frame = NSRect(x: padX/2, y: padY/2, width: ls.width, height: ls.height)
    box.frame = NSRect(x: 0, y: 0, width: w, height: h)
    panel.setFrame(NSRect(x: frame.minX + (frame.width - w) / 2, y: frame.minY + 90, width: w, height: h), display: true)
  }

  var last = ""
  func apply(_ cmd: String) {
    let c = cmd.trimmingCharacters(in: .whitespacesAndNewlines)
    if c.hasPrefix("SHOW\t") {
      layout(for: String(c.dropFirst(5)))
      panel.orderFrontRegardless()
    } else {
      panel.orderOut(nil)
    }
    last = c
  }
  apply(readCmd())

  // Esc dismisses (best-effort global monitor).
  NSEvent.addGlobalMonitorForEvents(matching: .keyDown) { e in
    if e.keyCode == 53 { panel.orderOut(nil) }
  }

  Timer.scheduledTimer(withTimeInterval: 0.15, repeats: true) { _ in
    let c = readCmd().trimmingCharacters(in: .whitespacesAndNewlines)
    if c != last { apply(c) }
  }
  app.run()
} else {
  print("usage: caption-daemon (show TEXT | hide | daemon)")
}
