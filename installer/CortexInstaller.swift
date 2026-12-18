// W3I — branded graphical installer front-end.
//
// Shows a dark, W3I-branded window (logo + emerald gradient progress bar)
// while running the remote install.sh. Progress advances one notch per "▶"
// phase marker the installer prints. Built by build-installer.sh with swiftc.
//
import Cocoa

// ── Brand palette (sampled from the W3I app icon) ────────────────────────────
func rgb(_ r: Int, _ g: Int, _ b: Int, _ a: CGFloat = 1) -> NSColor {
    NSColor(srgbRed: CGFloat(r)/255, green: CGFloat(g)/255, blue: CGFloat(b)/255, alpha: a)
}
let BG      = rgb(0x0D, 0x0F, 0x0E)   // near-black window
let TRACK   = rgb(0x20, 0x26, 0x23)   // progress track
let GREEN1  = rgb(0x1F, 0xB8, 0x76).cgColor
let GREEN2  = rgb(0x34, 0xE8, 0x9B).cgColor
let GREEN3  = rgb(0x5C, 0xF0, 0xB0).cgColor
let TEXT    = NSColor.white
let SUBTEXT = rgb(0x8A, 0x93, 0x8E)
let GREEN   = rgb(0x34, 0xE8, 0x9B)
let RED     = rgb(0xF0, 0x6A, 0x6A)

let INSTALL_URL = "__INSTALL_URL__"   // substituted at build time
let INSTALL_REPO = "__INSTALL_REPO__"
let INSTALL_TAG = "__INSTALL_TAG__"   // tag this DMG was built for; informational only, never pins the install
let INSTALL_PIN = "__INSTALL_PIN__"   // "1" for a Builder release: install exactly INSTALL_TAG (prereleases are never "latest")
// Always install the newest published release: follow releases/latest instead of the
// install.sh baked into this DMG, so an old installer cannot install an old Cortex.
// Non-release URLs (raw.githubusercontent dev builds) are used as given.
let INSTALL_PINNED = INSTALL_PIN == "1" && !INSTALL_TAG.isEmpty
let INSTALL_SCRIPT_URL: String = INSTALL_URL.contains("/releases/download/") && !INSTALL_PINNED
    ? "https://github.com/\(INSTALL_REPO)/releases/latest/download/install.sh"
    : INSTALL_URL
let INSTALL_VERSION_ENV: String = INSTALL_PINNED ? "CORTEX_VERSION='\(INSTALL_TAG)' " : ""
let PHASES = ["Checking Node.js and Bun", "Preflight", "Locating release", "Installing W3I.app",
              "Provisioning data dir", "Bun", "Dependencies", "Claude CLI",
              "Codex CLI", "Computer-control MCP server", "Google Chrome",
              "Other prerequisites"]

// ── Custom gradient progress bar ─────────────────────────────────────────────
final class ProgressBar: NSView {
    private let track = CALayer()
    private let fill  = CAGradientLayer()
    var fraction: CGFloat = 0 { didSet { update(animated: true) } }

    override init(frame f: NSRect) {
        super.init(frame: f)
        wantsLayer = true
        track.backgroundColor = TRACK.cgColor
        layer?.addSublayer(track)
        fill.colors = [GREEN1, GREEN2, GREEN3]
        fill.startPoint = CGPoint(x: 0, y: 0.5)
        fill.endPoint   = CGPoint(x: 1, y: 0.5)
        layer?.addSublayer(fill)
    }
    required init?(coder: NSCoder) { fatalError() }

    override func layout() {
        super.layout()
        let r = bounds.height / 2
        track.frame = bounds
        track.cornerRadius = r
        fill.cornerRadius = r
        update(animated: false)
    }
    private func update(animated: Bool) {
        let f = max(0, min(1, fraction))
        let w = f <= 0 ? 0 : max(bounds.height, bounds.width * f)
        CATransaction.begin()
        CATransaction.setDisableActions(!animated)
        if animated { CATransaction.setAnimationDuration(0.45) }
        fill.frame = CGRect(x: 0, y: 0, width: w, height: bounds.height)
        CATransaction.commit()
    }
}

// ── App ──────────────────────────────────────────────────────────────────────
final class AppDelegate: NSObject, NSApplicationDelegate {
    let W: CGFloat = 520
    let collapsedH: CGFloat = 300
    let expandedH: CGFloat = 520

    var window: NSWindow!
    let bar = ProgressBar(frame: .zero)
    let titleLabel = NSTextField(labelWithString: "Installing W3I")
    let phaseLabel = NSTextField(labelWithString: "Preparing…")
    let pctLabel   = NSTextField(labelWithString: "0%")
    let actionButton = NSButton(title: "Cancel", target: nil, action: nil)
    let disclosure = NSButton(title: "", target: nil, action: nil)
    let copyButton = NSButton(title: "Copy", target: nil, action: nil)
    let logScroll  = NSScrollView(frame: .zero)
    let logText    = NSTextView(frame: .zero)

    var phaseIndex = 0
    var creepTimer: Timer?
    // Running progress is capped below 1.0; a ▶ marker only means a phase has
    // *started*, so the installer is still working after the last one. Only
    // finish() (process exit) fills the bar to 100%.
    let runningCap: CGFloat = 0.96
    var task: Process?
    var fullLog = ""        // complete install output (for the log panel + copy)
    var done = false
    var expanded = false

    func applicationDidFinishLaunching(_ note: Notification) {
        buildWindow()
        NSApp.activate(ignoringOtherApps: true)
        // Hidden self-render mode for design preview/QA: set CORTEX_PREVIEW_SHOT
        // to a PNG path; the window renders a sample state, saves, and exits.
        if let out = ProcessInfo.processInfo.environment["CORTEX_PREVIEW_SHOT"] {
            renderPreview(to: out); return
        }
        startPreflight()
    }

    func renderPreview(to path: String) {
        phaseIndex = 7
        phaseLabel.stringValue = PHASES[6]
        bar.fraction = CGFloat(phaseIndex) / CGFloat(PHASES.count)
        pctLabel.stringValue = "\(Int(bar.fraction * 100))%"
        fullLog = "W3I — installer\n▶ Preflight\n  ✓ macOS / arm64\n▶ Locating release\n  ✓ release v1.4.2\n▶ Installing W3I.app\n  ✓ unpacked to /Applications\n▶ Bun\n  ✓ bun 1.1.30\n▶ Claude CLI\n  ✓ installed\n"
        logText.string = fullLog
        if ProcessInfo.processInfo.environment["CORTEX_PREVIEW_EXPANDED"] != nil { toggleLogs() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) {
            guard let v = self.window.contentView,
                  let rep = v.bitmapImageRepForCachingDisplay(in: v.bounds) else { exit(1) }
            v.cacheDisplay(in: v.bounds, to: rep)
            if let png = rep.representation(using: .png, properties: [:]) {
                try? png.write(to: URL(fileURLWithPath: path))
            }
            exit(0)
        }
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ s: NSApplication) -> Bool { true }

    let logo = NSImageView(frame: .zero)

    // ---- UI ----
    func buildWindow() {
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: W, height: collapsedH),
                          styleMask: [.titled, .fullSizeContentView],
                          backing: .buffered, defer: false)
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.isMovableByWindowBackground = true
        window.backgroundColor = BG
        // Force dark appearance so native buttons (Copy/Cancel) and the failure
        // alert render light-on-dark instead of invisible black text.
        window.appearance = NSAppearance(named: .darkAqua)
        window.standardWindowButton(.miniaturizeButton)?.isHidden = true
        window.standardWindowButton(.zoomButton)?.isHidden = true
        window.standardWindowButton(.closeButton)?.isHidden = true

        let content = NSView(frame: NSRect(x: 0, y: 0, width: W, height: collapsedH))
        content.wantsLayer = true
        content.autoresizesSubviews = false
        content.layer?.backgroundColor = BG.cgColor   // paint the dark brand bg

        if let path = Bundle.main.path(forResource: "w3i_logo", ofType: "png"),
           let img = NSImage(contentsOfFile: path) { logo.image = img }
        logo.imageScaling = .scaleProportionallyUpOrDown
        content.addSubview(logo)

        style(titleLabel, size: 19, weight: .semibold, color: TEXT)
        style(phaseLabel, size: 13, weight: .regular, color: SUBTEXT)
        style(pctLabel,   size: 12, weight: .medium,  color: SUBTEXT)
        content.addSubview(bar)
        content.addSubview(titleLabel)
        content.addSubview(phaseLabel)
        content.addSubview(pctLabel)

        // Collapsible log panel (hidden until expanded)
        logScroll.hasVerticalScroller = true
        logScroll.borderType = .noBorder
        logScroll.drawsBackground = true
        logScroll.backgroundColor = rgb(0x08, 0x0A, 0x09)
        logScroll.wantsLayer = true
        logScroll.layer?.cornerRadius = 8
        logScroll.layer?.masksToBounds = true
        logText.isEditable = false
        logText.drawsBackground = true
        logText.backgroundColor = rgb(0x08, 0x0A, 0x09)
        logText.textColor = rgb(0xC8, 0xD0, 0xCC)
        logText.font = NSFont.monospacedSystemFont(ofSize: 10, weight: .regular)
        logText.textContainerInset = NSSize(width: 8, height: 8)
        logText.autoresizingMask = [.width]
        logScroll.documentView = logText
        logScroll.isHidden = true
        content.addSubview(logScroll)

        // Disclosure toggle (always visible) + Copy (only when expanded)
        disclosure.isBordered = false
        disclosure.target = self
        disclosure.action = #selector(toggleLogs)
        copyButton.bezelStyle = .rounded
        copyButton.target = self
        copyButton.action = #selector(copyLogs)
        copyButton.isHidden = true
        content.addSubview(disclosure)
        content.addSubview(copyButton)

        // Action button (Cancel during install → Done/Quit after)
        actionButton.bezelStyle = .rounded
        actionButton.target = self
        actionButton.action = #selector(actionPressed)
        content.addSubview(actionButton)

        window.contentView = content
        relayout(collapsedH)
        window.center()
        window.makeKeyAndOrderFront(nil)
    }

    func style(_ l: NSTextField, size: CGFloat, weight: NSFont.Weight, color: NSColor) {
        l.alignment = .center
        l.font = NSFont.systemFont(ofSize: size, weight: weight)
        l.textColor = color
        l.isBezeled = false; l.isEditable = false; l.drawsBackground = false
    }

    // Position everything for a given content height (header pinned to top,
    // controls pinned to bottom, log panel fills the middle when expanded).
    func relayout(_ H: CGFloat) {
        let logoSize: CGFloat = 84
        logo.frame       = NSRect(x: (W - logoSize)/2, y: H - 36 - logoSize, width: logoSize, height: logoSize)
        titleLabel.frame = NSRect(x: 20, y: H - 150, width: W - 40, height: 26)
        phaseLabel.frame = NSRect(x: 20, y: H - 178, width: W - 40, height: 20)
        bar.frame        = NSRect(x: 40, y: H - 222, width: W - 80, height: 10)
        pctLabel.frame   = NSRect(x: 20, y: H - 248, width: W - 40, height: 18)

        disclosure.frame  = NSRect(x: 36, y: 20, width: 130, height: 28)
        copyButton.frame  = NSRect(x: 170, y: 20, width: 76, height: 28)
        actionButton.frame = NSRect(x: W - 130, y: 18, width: 100, height: 32)

        logScroll.frame = NSRect(x: 40, y: 60, width: W - 80, height: max(0, H - 60 - 264))
        let attrs: [NSAttributedString.Key: Any] = [
            .foregroundColor: SUBTEXT, .font: NSFont.systemFont(ofSize: 12)]
        disclosure.attributedTitle = NSAttributedString(
            string: expanded ? "▾ Hide logs" : "▸ Show logs", attributes: attrs)
    }

    @objc func toggleLogs() {
        expanded.toggle()
        logScroll.isHidden = !expanded
        copyButton.isHidden = !expanded
        let newH = expanded ? expandedH : collapsedH
        var f = window.frame
        let top = f.origin.y + f.size.height      // keep the window's top edge fixed
        f.size.height = newH
        f.origin.y = top - newH
        window.setFrame(f, display: true, animate: true)
        relayout(newH)
        if expanded { logText.scrollToEndOfDocument(nil) }
    }

    @objc func copyLogs() {
        let pb = NSPasteboard.general
        pb.clearContents()
        pb.setString(fullLog, forType: .string)
        copyButton.title = "Copied"
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { self.copyButton.title = "Copy" }
    }

    // ---- Runtime preflight ----
    // Check Node.js and Bun before install.sh downloads the app and support
    // bundle: a runtime that exists but cannot run used to fail the install only
    // at the very end. The bundled script fixes Cortex-managed copies itself and
    // exits 10 when a user-managed copy is broken.
    func startPreflight() {
        if !applicationsFolderIsWritable() { showAdminRequiredAlert(); return }
        guard let script = Bundle.main.path(forResource: "runtime-preflight", ofType: "sh") else {
            startInstall(); return
        }
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/bash")
        p.arguments = [script]
        let pipe = Pipe()
        p.standardOutput = pipe
        p.standardError  = pipe
        pipe.fileHandleForReading.readabilityHandler = { [weak self] h in
            let data = h.availableData
            guard !data.isEmpty, let s = String(data: data, encoding: .utf8) else { return }
            DispatchQueue.main.async { self?.consume(s) }
        }
        p.terminationHandler = { [weak self] proc in
            // Drain what the handler has not delivered yet: the BLOCKED lines
            // are the last output and must reach fullLog before the alert reads it.
            pipe.fileHandleForReading.readabilityHandler = nil
            let rest = pipe.fileHandleForReading.readDataToEndOfFile()
            let tail = String(data: rest, encoding: .utf8) ?? ""
            DispatchQueue.main.async {
                if !tail.isEmpty { self?.consume(tail) }
                self?.preflightFinished(code: proc.terminationStatus)
            }
        }
        task = p
        do { try p.run() } catch { startInstall() }
    }

    // ---- Install location preflight ----
    // install.sh copies the app into /Applications. A standard (non-admin)
    // account cannot write there, so say so now instead of after the download.
    func applicationsFolderIsWritable() -> Bool {
        FileManager.default.isWritableFile(atPath: "/Applications")
    }

    func showAdminRequiredAlert() {
        let a = NSAlert()
        a.messageText = "Administrator access is required"
        a.informativeText = "This Mac account (\(NSUserName())) cannot install apps into /Applications.\n\n"
            + "Sign in to an administrator account, or ask an administrator to run this installer, then open it again."
        a.alertStyle = .critical
        a.addButton(withTitle: "Quit")
        a.beginSheetModal(for: window) { _ in NSApp.terminate(nil) }
    }

    func preflightFinished(code: Int32) {
        guard !done else { return }
        if code == 0 { startInstall(); return }
        if code != 10 { finish(code: code); return }
        let blocked = fullLog.split(whereSeparator: \.isNewline)
            .filter { $0.hasPrefix("BLOCKED: ") }
            .map { String($0.dropFirst("BLOCKED: ".count)) }
        let a = NSAlert()
        a.messageText = "Node.js or Bun needs attention"
        a.informativeText = blocked.joined(separator: "\n\n")
            + "\n\nW3I may fail to install until this is fixed."
        a.alertStyle = .warning
        a.addButton(withTitle: "Quit")
        a.addButton(withTitle: "Continue Anyway")
        a.beginSheetModal(for: window) { response in
            if response == .alertSecondButtonReturn { self.startInstall() }
            else { NSApp.terminate(nil) }
        }
    }

    // ---- Install ----
    func startInstall() {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/bash")
        p.arguments = [
            "-lc",
            """
            set -e
            unset CORTEX_TOKEN GH_TOKEN GITHUB_TOKEN
            script="$(/usr/bin/mktemp -t cortex-install)"
            trap 'rm -f "$script"' EXIT
            /usr/bin/curl -qfsSL -o "$script" '\(INSTALL_SCRIPT_URL)'
            test -s "$script"
            /usr/bin/env \(INSTALL_VERSION_ENV)CORTEX_PUBLIC_REPO='\(INSTALL_REPO)' /bin/bash "$script" 2>&1
            """
        ]
        // The signed W3I bundle carries its reviewed installer. Builder
        // channels without this resource keep the remote bootstrap above.
        if let script = Bundle.main.path(forResource: "install", ofType: "sh") {
            p.arguments = [script]
            var env = ProcessInfo.processInfo.environment
            for key in ["CORTEX_TOKEN", "GH_TOKEN", "GITHUB_TOKEN", "CORTEX_LOCAL_DIR", "CORTEX_IN_APP_UPDATE", "CORTEX_ARCH", "CORTEX_TAG_PREFIX", "CORTEX_DATA_DIR"] {
                env.removeValue(forKey: key)
            }
            env["CORTEX_PUBLIC_REPO"] = INSTALL_REPO
            env["CORTEX_SOURCE_REPO"] = INSTALL_REPO
            env["CORTEX_VERSION"] = INSTALL_PINNED ? INSTALL_TAG : nil
            env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
            p.environment = env
        }
        let pipe = Pipe()
        p.standardOutput = pipe
        p.standardError  = pipe

        pipe.fileHandleForReading.readabilityHandler = { [weak self] h in
            let data = h.availableData
            guard !data.isEmpty, let s = String(data: data, encoding: .utf8) else { return }
            DispatchQueue.main.async { self?.consume(s) }
        }
        p.terminationHandler = { [weak self] proc in
            DispatchQueue.main.async { self?.finish(code: proc.terminationStatus) }
        }
        task = p
        do { try p.run() } catch { finish(code: 127) }
    }

    func consume(_ chunk: String) {
        fullLog += chunk
        logText.string = fullLog
        if expanded { logText.scrollToEndOfDocument(nil) }
        var advanced = false
        for line in chunk.split(whereSeparator: \.isNewline) where line.contains("▶") {
            phaseIndex = min(phaseIndex + 1, PHASES.count)
            phaseLabel.stringValue = PHASES[min(phaseIndex - 1, PHASES.count - 1)]
            advanced = true
        }
        if advanced { startCreep() }
    }

    // A ▶ marker means phase `phaseIndex` just started, so phases 1…phaseIndex-1
    // are done and this one is in progress. Snap the bar to the completed-phase
    // boundary, then ease it toward the next boundary while the phase runs — so a
    // long phase keeps visibly advancing instead of freezing at a high number.
    // The bar never reaches `upper` (or 100%) on its own; the next marker, or
    // finish(), carries it the rest of the way.
    func startCreep() {
        creepTimer?.invalidate()
        let n = CGFloat(PHASES.count)
        let lower = CGFloat(max(phaseIndex - 1, 0)) / n * runningCap
        let upper = CGFloat(phaseIndex) / n * runningCap
        if bar.fraction < lower { bar.fraction = lower }
        pctLabel.stringValue = "\(Int(bar.fraction * 100))%"
        creepTimer = Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self] t in
            guard let self = self, !self.done else { t.invalidate(); return }
            let next = self.bar.fraction + (upper - self.bar.fraction) * 0.04
            guard next - self.bar.fraction > 0.0008 else { return }  // settled near `upper`
            self.bar.fraction = min(upper, next)
            self.pctLabel.stringValue = "\(Int(self.bar.fraction * 100))%"
        }
    }

    func finish(code: Int32) {
        guard !done else { return }
        done = true
        creepTimer?.invalidate()
        bar.fraction = 1
        pctLabel.stringValue = "100%"
        if code == 0 {
            titleLabel.stringValue = "W3I installed"
            phaseLabel.stringValue = "Installation complete"
            phaseLabel.textColor = GREEN
            actionButton.title = "Done"
            // Auto-close shortly after success (Done still closes it sooner).
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.6) {
                NSApp.terminate(nil)
            }
        } else {
            titleLabel.stringValue = "Installation failed"
            phaseLabel.stringValue = "Exit code \(code) — see details"
            phaseLabel.textColor = RED
            actionButton.title = "Quit"
            showFailure(code: code)
        }
    }

    func showFailure(code: Int32) {
        let a = NSAlert()
        a.messageText = "W3I installation failed (code \(code))"
        a.informativeText = String(fullLog.suffix(1500))
        a.alertStyle = .critical
        a.addButton(withTitle: "OK")
        a.beginSheetModal(for: window, completionHandler: nil)
    }

    @objc func actionPressed() {
        if !done, let t = task, t.isRunning { t.terminate() }
        NSApp.terminate(nil)
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
