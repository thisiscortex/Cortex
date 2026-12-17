import AppKit

// Minimal Skydive-style on-screen caption: transparent click-through panel,
// bottom-center text, auto-dismiss. Args: text + seconds. Frame-based layout.
let args = CommandLine.arguments.dropFirst()
let text = String(args.first ?? "overlay ok")
let secs = Double(args.dropFirst().first ?? "4") ?? 4.0

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let frame = NSScreen.main?.frame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)

let label = NSTextField(labelWithString: text)
label.font = NSFont.systemFont(ofSize: 28, weight: .semibold)
label.textColor = .white
label.alignment = .center
label.backgroundColor = .clear
label.isBordered = false
let ls = label.intrinsicContentSize
let padX: CGFloat = 56, padY: CGFloat = 28
let boxW = ls.width + padX, boxH = ls.height + padY
label.frame = NSRect(x: padX/2, y: padY/2, width: ls.width, height: ls.height)

let box = NSBox(frame: NSRect(x: 0, y: 0, width: boxW, height: boxH))
box.boxType = .custom
box.fillColor = NSColor.black.withAlphaComponent(0.72)
box.cornerRadius = 14
box.borderWidth = 0
box.addSubview(label)

let panelW = boxW, panelH = boxH
let panel = NSPanel(contentRect: NSRect(x: frame.minX + (frame.width - panelW) / 2,
                                        y: frame.minY + 90, width: panelW, height: panelH),
                    styleMask: [.borderless, .nonactivatingPanel],
                    backing: .buffered, defer: false)
panel.isOpaque = false
panel.backgroundColor = .clear
panel.hasShadow = false
panel.ignoresMouseEvents = true
panel.level = .screenSaver
panel.collectionBehavior = [.canJoinAllSpaces, .stationary]
panel.contentView?.addSubview(box)
panel.orderFrontRegardless()

Timer.scheduledTimer(withTimeInterval: secs, repeats: false) { _ in
  NSApplication.shared.terminate(nil)
}
app.run()
