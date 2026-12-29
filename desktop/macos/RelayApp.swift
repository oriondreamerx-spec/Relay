import Cocoa
import WebKit
import AVFoundation
import Speech
import UserNotifications
import Security

private enum RelayConfig {
    static let defaultURLString = "https://relay-two-alpha.vercel.app"
    static let bundleName = "Dawn"
    static let windowAutosaveName = "DawnMainWindow"
    static let localEnginePort = 8765
    static let darkBackground = NSColor(srgbRed: 0x1a / 255.0, green: 0x17 / 255.0, blue: 0x14 / 255.0, alpha: 1.0)
    static let lightBackground = NSColor(srgbRed: 0xfa / 255.0, green: 0xf6 / 255.0, blue: 0xf0 / 255.0, alpha: 1.0)

    static var startURL: URL {
        if let raw = ProcessInfo.processInfo.environment["RELAY_URL"],
           let url = URL(string: raw), !raw.isEmpty {
            return url
        }
        return URL(string: defaultURLString)!
    }

    static var allowedBridgeOrigins: [String] {
        var origins = Set<String>([
            "https://relay-two-alpha.vercel.app",
            "http://localhost:3000",
            "http://127.0.0.1:3000",
        ])
        if let scheme = startURL.scheme, let host = startURL.host {
            if let port = startURL.port {
                origins.insert("\(scheme)://\(host):\(port)")
            } else {
                origins.insert("\(scheme)://\(host)")
            }
        }
        if let extra = ProcessInfo.processInfo.environment["DAWN_ALLOWED_ORIGINS"] {
            for part in extra.split(separator: ",") {
                let cleaned = part.trimmingCharacters(in: .whitespacesAndNewlines)
                if !cleaned.isEmpty {
                    origins.insert(cleaned)
                }
            }
        }
        return Array(origins).sorted()
    }
}

private final class LocalEngineSupervisor {
    enum Status {
        case running(port: Int)
        case notInstalled
        case stopped

        var menuTitle: String {
            switch self {
            case .running(let port):
                return "本地技能引擎：运行中 (127.0.0.1:\(port))"
            case .notInstalled:
                return "本地技能引擎：未安装"
            case .stopped:
                return "本地技能引擎：未启动"
            }
        }
    }

    let bridgeToken: String
    let port: Int
    var onStatusChange: ((Status) -> Void)?

    private var process: Process?
    private var logHandle: FileHandle?
    private(set) var status: Status = .stopped {
        didSet {
            let current = status
            DispatchQueue.main.async { [weak self] in
                self?.onStatusChange?(current)
            }
        }
    }

    init(port: Int = RelayConfig.localEnginePort) {
        self.port = port
        self.bridgeToken = Self.generateRandomHexToken(byteCount: 32)
    }

    private static func generateRandomHexToken(byteCount: Int) -> String {
        var bytes = [UInt8](repeating: 0, count: byteCount)
        let rc = SecRandomCopyBytes(kSecRandomDefault, byteCount, &bytes)
        if rc == errSecSuccess {
            return bytes.map { String(format: "%02x", $0) }.joined()
        }
        return UUID().uuidString.replacingOccurrences(of: "-", with: "")
            + UUID().uuidString.replacingOccurrences(of: "-", with: "")
    }

    var logFileURL: URL {
        let home = FileManager.default.homeDirectoryForCurrentUser
        return home
            .appendingPathComponent("Library", isDirectory: true)
            .appendingPathComponent("Logs", isDirectory: true)
            .appendingPathComponent("Dawn", isDirectory: true)
            .appendingPathComponent("local-engine.log", isDirectory: false)
    }

    var gradesFolderURL: URL {
        let home = FileManager.default.homeDirectoryForCurrentUser
        let preferred = home
            .appendingPathComponent("Downloads", isDirectory: true)
            .appendingPathComponent("Dawn_成绩单", isDirectory: true)
        if FileManager.default.fileExists(atPath: preferred.path) {
            return preferred
        }
        return home.appendingPathComponent("Downloads", isDirectory: true)
    }

    private func resolveEngineExecutable() -> (python: URL, script: URL)? {
        let fm = FileManager.default
        let env = ProcessInfo.processInfo.environment

        // 1. Explicit DAWN_ENGINE_PYTHON env var (for development / debugging)
        if let customPy = env["DAWN_ENGINE_PYTHON"], !customPy.isEmpty,
           fm.isExecutableFile(atPath: customPy) {
            let pyURL = URL(fileURLWithPath: customPy)
            if let customScript = env["DAWN_ENGINE_SCRIPT"], !customScript.isEmpty,
               fm.fileExists(atPath: customScript) {
                return (pyURL, URL(fileURLWithPath: customScript))
            }
            let engineRoot = pyURL
                .deletingLastPathComponent() // bin
                .deletingLastPathComponent() // .venv
                .deletingLastPathComponent() // local-engine
            let scriptURL = engineRoot.appendingPathComponent("run.py")
            if fm.fileExists(atPath: scriptURL.path) {
                return (pyURL, scriptURL)
            }
        }

        // 2. Project development paths (DAWN_ENGINE_DIR or walking parents of Dawn.app / cwd)
        var candidateRoots: [URL] = []
        if let envDir = env["DAWN_ENGINE_DIR"], !envDir.isEmpty {
            candidateRoots.append(URL(fileURLWithPath: envDir, isDirectory: true))
        }

        var cursor = Bundle.main.bundleURL
        for _ in 0..<6 {
            cursor = cursor.deletingLastPathComponent()
            candidateRoots.append(cursor.appendingPathComponent("local-engine", isDirectory: true))
        }
        let cwd = URL(fileURLWithPath: fm.currentDirectoryPath, isDirectory: true)
        candidateRoots.append(cwd.appendingPathComponent("local-engine", isDirectory: true))

        // 3. Installed user Application Support path
        let appSupport = fm.homeDirectoryForCurrentUser
            .appendingPathComponent("Library", isDirectory: true)
            .appendingPathComponent("Application Support", isDirectory: true)
            .appendingPathComponent("Dawn", isDirectory: true)
            .appendingPathComponent("engine", isDirectory: true)
        candidateRoots.append(appSupport)

        for root in candidateRoots {
            let py = root
                .appendingPathComponent(".venv", isDirectory: true)
                .appendingPathComponent("bin", isDirectory: true)
                .appendingPathComponent("python", isDirectory: false)
            let script = root.appendingPathComponent("run.py", isDirectory: false)
            if fm.isExecutableFile(atPath: py.path) && fm.fileExists(atPath: script.path) {
                return (py, script)
            }
        }

        return nil
    }

    func start() {
        stop()

        guard let target = resolveEngineExecutable() else {
            status = .notInstalled
            return
        }

        let fm = FileManager.default
        let logDir = logFileURL.deletingLastPathComponent()
        try? fm.createDirectory(at: logDir, withIntermediateDirectories: true)
        if !fm.fileExists(atPath: logFileURL.path) {
            fm.createFile(atPath: logFileURL.path, contents: nil)
        }

        let handle = try? FileHandle(forWritingTo: logFileURL)
        handle?.seekToEndOfFile()
        logHandle = handle

        let proc = Process()
        proc.executableURL = target.python
        proc.arguments = [target.script.path]
        proc.currentDirectoryURL = target.script.deletingLastPathComponent()

        var env = ProcessInfo.processInfo.environment
        env["DAWN_BRIDGE_TOKEN"] = bridgeToken
        env["DAWN_ENGINE_PORT"] = String(port)
        env["DAWN_ALLOWED_ORIGINS"] = RelayConfig.allowedBridgeOrigins.joined(separator: ",")
        env["PYTHONUNBUFFERED"] = "1"
        proc.environment = env

        if let handle = handle {
            proc.standardOutput = handle
            proc.standardError = handle
        }

        proc.terminationHandler = { [weak self] terminated in
            guard let self = self else { return }
            if self.process === terminated {
                self.process = nil
                self.status = .stopped
            }
        }

        do {
            try proc.run()
            self.process = proc
            self.status = .running(port: port)
        } catch {
            self.process = nil
            self.status = .stopped
        }
    }

    func stop() {
        guard let proc = process else {
            if let handle = logHandle {
                try? handle.close()
                logHandle = nil
            }
            return
        }
        process = nil
        if proc.isRunning {
            proc.terminate()
            let deadline = Date().addingTimeInterval(1.5)
            while proc.isRunning && Date() < deadline {
                Thread.sleep(forTimeInterval: 0.05)
            }
            if proc.isRunning {
                kill(proc.processIdentifier, SIGKILL)
            }
        }
        if let handle = logHandle {
            try? handle.close()
            logHandle = nil
        }
        status = .stopped
    }

    func restart() {
        stop()
        start()
    }

    func openLogFile() {
        let fm = FileManager.default
        if fm.fileExists(atPath: logFileURL.path) {
            NSWorkspace.shared.open(logFileURL)
        } else {
            let dir = logFileURL.deletingLastPathComponent()
            try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
            NSWorkspace.shared.open(dir)
        }
    }

    func openGradesFolder() {
        NSWorkspace.shared.open(gradesFolderURL)
    }
}

final class RelayAppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, WKDownloadDelegate, UNUserNotificationCenterDelegate {
    private var window: NSWindow!
    private var webView: WKWebView!
    private var statusItem: NSStatusItem!
    private var statusMenu: NSMenu!
    private var engineStatusMenuItem: NSMenuItem?
    private let localEngine = LocalEngineSupervisor()
    private var isQuitting = false
    private var downloadDestinations: [ObjectIdentifier: URL] = [:]

    // Native macOS Speech Recognition (zh-CN)
    private let speechRecognizer = SFSpeechRecognizer(locale: Locale(identifier: "zh-CN"))
    private let audioEngine = AVAudioEngine()
    private var recognitionRequest: SFSpeechAudioBufferRecognitionRequest?
    private var recognitionTask: SFSpeechRecognitionTask?
    private var speechSilenceTimer: Timer?
    private var speechFinishTimer: Timer?
    private var latestTranscript = ""
    private var isSpeechRunning = false
    private var isPushToTalkMode = false
    private var localKeyMonitor: Any?
    private var deliveredReminderIds: Set<String> = []

    func applicationDidFinishLaunching(_ notification: Notification) {
        UNUserNotificationCenter.current().delegate = self
        setupMainMenu()
        setupStatusBarItem()
        localEngine.onStatusChange = { [weak self] status in
            self?.engineStatusMenuItem?.title = status.menuTitle
        }
        localEngine.start()
        setupWindowAndWebView()
        setupModifierComboMonitor()
        loadHomePage()

        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
    }

    private func setupModifierComboMonitor() {
        localKeyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self = self else { return event }
            // During Push-to-Talk recording, pressing ANY non-modifier key cancels voice cleanly
            // and swallows the key so Cmd+C / Cmd+W / Cmd+R / Cmd+Q / Cmd+Esc won't fire!
            if self.isSpeechRunning && self.isPushToTalkMode {
                DispatchQueue.main.async {
                    self.stopNativeSpeech(emitFinal: false)
                    self.webView?.evaluateJavaScript(
                        "window.__dawnCancelVoice && window.__dawnCancelVoice();",
                        completionHandler: nil
                    )
                }
                return nil
            }
            let mods = event.modifierFlags.intersection([.command, .option, .control])
            if !mods.isEmpty {
                DispatchQueue.main.async {
                    self.webView?.evaluateJavaScript(
                        "window.__dawnCancelHold && window.__dawnCancelHold();",
                        completionHandler: nil
                    )
                }
            }
            return event
        }
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        isQuitting = true
        localEngine.stop()
        return .terminateNow
    }

    func applicationWillTerminate(_ notification: Notification) {
        localEngine.stop()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        // Keep running in the menu bar when the main window is closed.
        return false
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showMainWindow()
        return true
    }

    // MARK: - Window & WebView

    private func setupWindowAndWebView() {
        let initialRect = NSRect(x: 0, y: 0, width: 1280, height: 820)
        window = NSWindow(
            contentRect: initialRect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = RelayConfig.bundleName
        window.minSize = NSSize(width: 860, height: 580)
        window.titlebarAppearsTransparent = true
        window.backgroundColor = RelayConfig.lightBackground
        window.appearance = NSAppearance(named: .aqua)
        window.isReleasedWhenClosed = false
        window.delegate = self

        if !window.setFrameUsingName(RelayConfig.windowAutosaveName) {
            window.center()
        }
        window.setFrameAutosaveName(RelayConfig.windowAutosaveName)

        let userContentController = WKUserContentController()
        userContentController.add(self, name: "relayTheme")
        userContentController.add(self, name: "dawnSpeech")
        userContentController.add(self, name: "dawnNotify")

        let themeBridgeScript = """
        (function() {
          window.__dawnNativeSpeechVersion = 2;
          window.__dawnNativeNotifyVersion = 1;
          function notifyTheme() {
            var t = document.documentElement.getAttribute('data-theme') || 'dark';
            if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.relayTheme) {
              window.webkit.messageHandlers.relayTheme.postMessage(t);
            }
          }
          var observer = new MutationObserver(notifyTheme);
          observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
          if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', notifyTheme);
          } else {
            notifyTheme();
          }
        })();
        """
        userContentController.addUserScript(
            WKUserScript(source: themeBridgeScript, injectionTime: .atDocumentEnd, forMainFrameOnly: true)
        )

        // Inject read-only local skill bridge token strictly for allowlisted Dawn origins
        let allowedOriginsJSON: String = {
            if let data = try? JSONSerialization.data(withJSONObject: RelayConfig.allowedBridgeOrigins),
               let str = String(data: data, encoding: .utf8) {
                return str
            }
            return "[]"
        }()
        let bridgeInjectScript = """
        (function() {
          try {
            var allowed = \(allowedOriginsJSON);
            if (allowed.indexOf(window.location.origin) === -1) return;
            Object.defineProperty(window, '__DAWN_BRIDGE__', {
              value: Object.freeze({
                baseUrl: 'http://127.0.0.1:\(localEngine.port)',
                wsUrl: 'ws://127.0.0.1:\(localEngine.port)/ws/execution',
                token: '\(localEngine.bridgeToken)',
                platform: 'macos'
              }),
              writable: false,
              configurable: false,
              enumerable: false
            });
          } catch (e) {}
        })();
        """
        userContentController.addUserScript(
            WKUserScript(source: bridgeInjectScript, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        )

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.userContentController = userContentController
        config.preferences.javaScriptCanOpenWindowsAutomatically = false

        webView = WKWebView(frame: window.contentView?.bounds ?? initialRect, configuration: config)
        webView.autoresizingMask = [.width, .height]
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = false
        webView.setValue(false, forKey: "drawsBackground")
        if #available(macOS 13.3, *) {
            webView.isInspectable = true
        }

        window.contentView = webView
    }

    private func loadHomePage() {
        let request = URLRequest(url: RelayConfig.startURL, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 30)
        webView.load(request)
    }

    // MARK: - Window Actions

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if isQuitting {
            return true
        }
        // Hide to menu bar instead of quitting.
        sender.orderOut(nil)
        return false
    }

    @objc private func showMainWindow() {
        if window.isMiniaturized {
            window.deminiaturize(nil)
        }
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
    }

    @objc private func toggleMainWindow() {
        if window.isVisible && NSApp.isActive {
            window.orderOut(nil)
        } else {
            showMainWindow()
        }
    }

    @objc private func reloadPage() {
        if webView.url == nil || webView.url?.scheme == "about" {
            loadHomePage()
        } else {
            webView.reload()
        }
    }

    @objc private func goHome() {
        loadHomePage()
        showMainWindow()
    }

    @objc private func openInDefaultBrowser() {
        let targetURL = (webView.url?.scheme?.hasPrefix("http") == true) ? webView.url! : RelayConfig.startURL
        NSWorkspace.shared.open(targetURL)
    }

    @objc private func zoomIn() {
        webView.pageZoom = min(webView.pageZoom + 0.1, 2.0)
    }

    @objc private func zoomOut() {
        webView.pageZoom = max(webView.pageZoom - 0.1, 0.7)
    }

    @objc private func resetZoom() {
        webView.pageZoom = 1.0
    }

    @objc private func restartLocalEngine() {
        localEngine.restart()
    }

    @objc private func openLocalEngineLog() {
        localEngine.openLogFile()
    }

    @objc private func openGradesDownloadFolder() {
        localEngine.openGradesFolder()
    }

    @objc private func quitApp() {
        isQuitting = true
        localEngine.stop()
        NSApp.terminate(nil)
    }

    // MARK: - Status Bar (Menu Bar)

    private func setupStatusBarItem() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        if let button = statusItem.button {
            button.image = makeStatusBarIcon()
            button.toolTip = "Dawn 晨光工作台（左键显示/隐藏，右键菜单）"
            button.target = self
            button.action = #selector(statusItemClicked(_:))
            button.sendAction(on: [.leftMouseUp, .rightMouseUp])
        }

        statusMenu = NSMenu()
        let toggleItem = NSMenuItem(title: "显示 / 隐藏 Dawn", action: #selector(toggleMainWindow), keyEquivalent: "")
        toggleItem.target = self
        statusMenu.addItem(toggleItem)

        let reloadItem = NSMenuItem(title: "刷新页面", action: #selector(reloadPage), keyEquivalent: "")
        reloadItem.target = self
        statusMenu.addItem(reloadItem)

        let browserItem = NSMenuItem(title: "在浏览器中打开", action: #selector(openInDefaultBrowser), keyEquivalent: "")
        browserItem.target = self
        statusMenu.addItem(browserItem)

        statusMenu.addItem(.separator())

        let engineStatusItem = NSMenuItem(title: localEngine.status.menuTitle, action: nil, keyEquivalent: "")
        engineStatusItem.isEnabled = false
        statusMenu.addItem(engineStatusItem)
        engineStatusMenuItem = engineStatusItem

        let restartEngineItem = NSMenuItem(title: "重启本地技能引擎", action: #selector(restartLocalEngine), keyEquivalent: "")
        restartEngineItem.target = self
        statusMenu.addItem(restartEngineItem)

        let openLogItem = NSMenuItem(title: "查看引擎日志", action: #selector(openLocalEngineLog), keyEquivalent: "")
        openLogItem.target = self
        statusMenu.addItem(openLogItem)

        let openFolderItem = NSMenuItem(title: "打开成绩单目录", action: #selector(openGradesDownloadFolder), keyEquivalent: "")
        openFolderItem.target = self
        statusMenu.addItem(openFolderItem)

        statusMenu.addItem(.separator())

        let quitItem = NSMenuItem(title: "退出 Dawn", action: #selector(quitApp), keyEquivalent: "q")
        quitItem.target = self
        statusMenu.addItem(quitItem)
    }

    @objc private func statusItemClicked(_ sender: NSStatusBarButton) {
        guard let event = NSApp.currentEvent else {
            toggleMainWindow()
            return
        }
        if event.type == .rightMouseUp || event.modifierFlags.contains(.control) {
            statusItem.menu = statusMenu
            statusItem.button?.performClick(nil)
            statusItem.menu = nil
        } else {
            toggleMainWindow()
        }
    }

    private func makeStatusBarIcon() -> NSImage {
        let size = NSSize(width: 18, height: 18)
        let image = NSImage(size: size, flipped: false) { _ in
            NSColor.black.setStroke()

            // Minimal Dawn horizon + rising sun arc
            let horizon = NSBezierPath()
            horizon.move(to: NSPoint(x: 2.2, y: 5.2))
            horizon.line(to: NSPoint(x: 15.8, y: 5.2))
            horizon.lineWidth = 1.6
            horizon.lineCapStyle = .round
            horizon.stroke()

            let sunArc = NSBezierPath()
            sunArc.appendArc(withCenter: NSPoint(x: 9.0, y: 5.2), radius: 4.5, startAngle: 0, endAngle: 180, clockwise: false)
            sunArc.lineWidth = 1.6
            sunArc.lineCapStyle = .round
            sunArc.stroke()

            // Top morning ray
            let ray = NSBezierPath()
            ray.move(to: NSPoint(x: 9.0, y: 12.2))
            ray.line(to: NSPoint(x: 9.0, y: 14.8))
            ray.lineWidth = 1.6
            ray.lineCapStyle = .round
            ray.stroke()

            return true
        }
        image.isTemplate = true
        return image
    }

    // MARK: - Main Application Menu (enables Cmd+C/V/X/A/Z, Cmd+R, Cmd+W, Cmd+Q)

    private func setupMainMenu() {
        let mainMenu = NSMenu()

        // App Menu
        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)
        let appMenu = NSMenu(title: RelayConfig.bundleName)
        appMenu.addItem(withTitle: "关于 Dawn", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "隐藏 Dawn", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = appMenu.addItem(withTitle: "隐藏其他", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(withTitle: "全部显示", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        let quitMenuItem = NSMenuItem(title: "退出 Dawn", action: #selector(quitApp), keyEquivalent: "q")
        quitMenuItem.target = self
        appMenu.addItem(quitMenuItem)
        appMenuItem.submenu = appMenu

        // Edit Menu (essential for Copy/Paste/Cut/Undo/Select All in WKWebView)
        let editMenuItem = NSMenuItem()
        mainMenu.addItem(editMenuItem)
        let editMenu = NSMenu(title: "编辑")
        editMenu.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        let redo = editMenu.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenuItem.submenu = editMenu

        // View Menu
        let viewMenuItem = NSMenuItem()
        mainMenu.addItem(viewMenuItem)
        let viewMenu = NSMenu(title: "显示")
        let reloadItem = NSMenuItem(title: "刷新页面", action: #selector(reloadPage), keyEquivalent: "r")
        reloadItem.target = self
        viewMenu.addItem(reloadItem)
        let homeItem = NSMenuItem(title: "回到工作台首页", action: #selector(goHome), keyEquivalent: "")
        homeItem.target = self
        viewMenu.addItem(homeItem)
        viewMenu.addItem(.separator())
        let zoomInItem = NSMenuItem(title: "放大", action: #selector(zoomIn), keyEquivalent: "+")
        zoomInItem.target = self
        viewMenu.addItem(zoomInItem)
        let zoomOutItem = NSMenuItem(title: "缩小", action: #selector(zoomOut), keyEquivalent: "-")
        zoomOutItem.target = self
        viewMenu.addItem(zoomOutItem)
        let resetZoomItem = NSMenuItem(title: "实际大小", action: #selector(resetZoom), keyEquivalent: "0")
        resetZoomItem.target = self
        viewMenu.addItem(resetZoomItem)
        viewMenu.addItem(.separator())
        let fullScreen = viewMenu.addItem(withTitle: "进入全屏幕", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fullScreen.keyEquivalentModifierMask = [.command, .control]
        viewMenuItem.submenu = viewMenu

        // Window Menu
        let windowMenuItem = NSMenuItem()
        mainMenu.addItem(windowMenuItem)
        let windowMenu = NSMenu(title: "窗口")
        windowMenu.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "关闭窗口（最小化到菜单栏）", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        windowMenuItem.submenu = windowMenu

        NSApp.mainMenu = mainMenu
    }

    // MARK: - Theme Sync & Native Speech Bridge

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "dawnNotify" {
            DispatchQueue.main.async { [weak self] in
                self?.handleNotifyMessage(message.body)
            }
            return
        }

        if message.name == "dawnSpeech", let action = message.body as? String {
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                if action == "start" {
                    self.startNativeSpeech(pushToTalk: false)
                } else if action == "start_ptt" {
                    self.startNativeSpeech(pushToTalk: true)
                } else if action == "finish" {
                    self.finishNativeSpeech()
                } else if action == "stop" {
                    self.stopNativeSpeech(emitFinal: false)
                }
            }
            return
        }

        guard message.name == "relayTheme", let theme = message.body as? String else { return }
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            if theme == "light" {
                self.window.backgroundColor = RelayConfig.lightBackground
                self.window.appearance = NSAppearance(named: .aqua)
            } else {
                self.window.backgroundColor = RelayConfig.darkBackground
                self.window.appearance = NSAppearance(named: .darkAqua)
            }
        }
    }

    private func sendSpeechEvent(_ payload: [String: String]) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else { return }
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(
                "window.__dawnNativeSpeech && window.__dawnNativeSpeech(\(json));",
                completionHandler: nil
            )
        }
    }

    private func startNativeSpeech(pushToTalk: Bool = false) {
        stopNativeSpeech(emitFinal: false)
        isPushToTalkMode = pushToTalk

        guard let recognizer = speechRecognizer, recognizer.isAvailable else {
            isPushToTalkMode = false
            sendSpeechEvent(["type": "error", "message": "系统中文语音识别暂不可用，请检查网络或系统听写设置"])
            return
        }

        SFSpeechRecognizer.requestAuthorization { [weak self] authStatus in
            guard let self = self else { return }
            guard authStatus == .authorized else {
                self.isPushToTalkMode = false
                self.sendSpeechEvent([
                    "type": "error",
                    "message": "请在「系统设置 → 隐私与安全性 → 语音识别」中允许 Dawn"
                ])
                return
            }

            AVCaptureDevice.requestAccess(for: .audio) { granted in
                DispatchQueue.main.async {
                    guard granted else {
                        self.isPushToTalkMode = false
                        self.sendSpeechEvent([
                            "type": "error",
                            "message": "请在「系统设置 → 隐私与安全性 → 麦克风」中允许 Dawn"
                        ])
                        return
                    }
                    self.beginAudioRecognition()
                }
            }
        }
    }

    private func beginAudioRecognition() {
        guard let recognizer = speechRecognizer, recognizer.isAvailable else {
            sendSpeechEvent(["type": "error", "message": "系统中文语音识别暂不可用"])
            return
        }

        latestTranscript = ""
        isSpeechRunning = true

        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        recognitionRequest = request

        let inputNode = audioEngine.inputNode
        let format = inputNode.outputFormat(forBus: 0)
        inputNode.removeTap(onBus: 0)
        inputNode.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
            self?.recognitionRequest?.append(buffer)
        }

        audioEngine.prepare()
        do {
            try audioEngine.start()
        } catch {
            stopNativeSpeech(emitFinal: false)
            sendSpeechEvent(["type": "error", "message": "无法启动麦克风采集：\(error.localizedDescription)"])
            return
        }

        recognitionTask = recognizer.recognitionTask(with: request) { [weak self] result, error in
            guard let self = self else { return }
            DispatchQueue.main.async {
                guard self.isSpeechRunning else { return }

                if let result = result {
                    let text = result.bestTranscription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !text.isEmpty {
                        self.latestTranscript = text
                        self.sendSpeechEvent(["type": "partial", "text": text])
                        if !self.isPushToTalkMode {
                            self.resetSpeechSilenceTimer()
                        }
                    }
                    if result.isFinal {
                        self.stopNativeSpeech(emitFinal: true)
                        return
                    }
                }

                if let error = error {
                    let transcript = self.latestTranscript
                    self.stopNativeSpeech(emitFinal: false)
                    if !transcript.isEmpty {
                        self.sendSpeechEvent(["type": "final", "text": transcript])
                    } else {
                        let nsErr = error as NSError
                        // Ignore user-cancelled or no-speech timeout cleanly
                        if nsErr.code == 216 || nsErr.code == 1110 {
                            self.sendSpeechEvent(["type": "end"])
                        } else {
                            self.sendSpeechEvent(["type": "error", "message": "语音识别中断，请重试"])
                        }
                    }
                }
            }
        }
    }

    private func resetSpeechSilenceTimer() {
        speechSilenceTimer?.invalidate()
        speechSilenceTimer = Timer.scheduledTimer(withTimeInterval: 1.8, repeats: false) { [weak self] _ in
            guard let self = self, self.isSpeechRunning else { return }
            self.stopNativeSpeech(emitFinal: true)
        }
    }

    private func finishNativeSpeech() {
        guard isSpeechRunning else { return }
        speechSilenceTimer?.invalidate()
        speechSilenceTimer = nil

        if audioEngine.isRunning {
            audioEngine.stop()
        }
        audioEngine.inputNode.removeTap(onBus: 0)
        recognitionRequest?.endAudio()

        speechFinishTimer?.invalidate()
        speechFinishTimer = Timer.scheduledTimer(withTimeInterval: 0.35, repeats: false) { [weak self] _ in
            guard let self = self, self.isSpeechRunning else { return }
            self.stopNativeSpeech(emitFinal: true)
        }
    }

    private func stopNativeSpeech(emitFinal: Bool) {
        speechSilenceTimer?.invalidate()
        speechSilenceTimer = nil
        speechFinishTimer?.invalidate()
        speechFinishTimer = nil

        let captured = latestTranscript
        let wasRunning = isSpeechRunning
        isSpeechRunning = false
        isPushToTalkMode = false

        if audioEngine.isRunning {
            audioEngine.stop()
        }
        audioEngine.inputNode.removeTap(onBus: 0)

        recognitionRequest?.endAudio()
        recognitionRequest = nil

        recognitionTask?.cancel()
        recognitionTask = nil

        latestTranscript = ""

        if emitFinal && wasRunning {
            if !captured.isEmpty {
                sendSpeechEvent(["type": "final", "text": captured])
            } else {
                sendSpeechEvent(["type": "end"])
            }
        }
    }

    // MARK: - Native macOS UserNotifications Bridge

    private func mapAuthorizationStatus(_ status: UNAuthorizationStatus) -> String {
        switch status {
        case .authorized:
            return "authorized"
        case .denied:
            return "denied"
        case .provisional:
            return "provisional"
        case .notDetermined:
            return "notDetermined"
        @unknown default:
            return "notDetermined"
        }
    }

    private func sendNotifyEvent(_ payload: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else { return }
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(
                "window.__dawnNativeNotify && window.__dawnNativeNotify(\(json));",
                completionHandler: nil
            )
        }
    }

    private func handleNotifyMessage(_ body: Any) {
        var payload: [String: Any]?
        if let dict = body as? [String: Any] {
            payload = dict
        } else if let str = body as? String,
                  let data = str.data(using: .utf8),
                  let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            payload = obj
        }
        guard let req = payload, let action = req["action"] as? String else { return }

        switch action {
        case "get_status":
            UNUserNotificationCenter.current().getNotificationSettings { [weak self] settings in
                guard let self = self else { return }
                self.sendNotifyEvent([
                    "type": "status",
                    "status": self.mapAuthorizationStatus(settings.authorizationStatus)
                ])
            }

        case "request_permission":
            UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { [weak self] granted, error in
                guard let self = self else { return }
                UNUserNotificationCenter.current().getNotificationSettings { settings in
                    var ev: [String: Any] = [
                        "type": "permission",
                        "granted": granted,
                        "status": self.mapAuthorizationStatus(settings.authorizationStatus)
                    ]
                    if let error = error {
                        ev["message"] = error.localizedDescription
                    }
                    self.sendNotifyEvent(ev)
                }
            }

        case "open_settings":
            if let url = URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension") {
                NSWorkspace.shared.open(url)
            }

        case "test":
            let sound = (req["sound"] as? Bool) ?? true
            let leadMinutes = (req["leadMinutes"] as? Int) ?? 10
            sendTestNotification(sound: sound, leadMinutes: leadMinutes)

        case "sync":
            let enabled = (req["enabled"] as? Bool) ?? true
            let sound = (req["sound"] as? Bool) ?? true
            let items = (req["items"] as? [[String: Any]]) ?? []
            syncScheduledNotifications(enabled: enabled, sound: sound, items: items)

        default:
            break
        }
    }

    private func sendTestNotification(sound: Bool, leadMinutes: Int) {
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { [weak self] settings in
            guard let self = self else { return }
            let scheduleNow: () -> Void = {
                let content = UNMutableNotificationContent()
                content.title = "Dawn 日程提醒测试"
                content.subtitle = "提前 \(leadMinutes) 分钟提醒已就绪"
                content.body = "有时间设定的待办将在开始前 \(leadMinutes) 分钟通过 macOS 系统通知提醒你"
                if sound {
                    content.sound = .default
                }
                content.userInfo = ["isTest": true]

                let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 1, repeats: false)
                let request = UNNotificationRequest(
                    identifier: "dawn-test-\(Int(Date().timeIntervalSince1970))",
                    content: content,
                    trigger: trigger
                )
                center.add(request) { error in
                    if let error = error {
                        self.sendNotifyEvent([
                            "type": "test_result",
                            "ok": false,
                            "status": "authorized",
                            "message": "发送测试通知失败：\(error.localizedDescription)"
                        ])
                    } else {
                        self.sendNotifyEvent([
                            "type": "test_result",
                            "ok": true,
                            "status": "authorized",
                            "message": "已发送系统测试通知，请留意屏幕右上角"
                        ])
                    }
                }
            }

            switch settings.authorizationStatus {
            case .authorized, .provisional:
                scheduleNow()
            case .notDetermined:
                center.requestAuthorization(options: [.alert, .sound, .badge]) { granted, error in
                    if granted {
                        scheduleNow()
                    } else {
                        self.sendNotifyEvent([
                            "type": "test_result",
                            "ok": false,
                            "status": "denied",
                            "message": error?.localizedDescription ?? "未获得系统通知权限，请在系统设置中允许 Dawn 发送通知"
                        ])
                    }
                }
            case .denied:
                self.sendNotifyEvent([
                    "type": "test_result",
                    "ok": false,
                    "status": "denied",
                    "message": "系统通知权限已关闭，请前往「系统设置 → 通知 → Dawn」开启"
                ])
            @unknown default:
                self.sendNotifyEvent([
                    "type": "test_result",
                    "ok": false,
                    "status": "notDetermined",
                    "message": "暂无法获取系统通知权限状态"
                ])
            }
        }
    }

    private func syncScheduledNotifications(enabled: Bool, sound: Bool, items: [[String: Any]]) {
        let center = UNUserNotificationCenter.current()
        center.getPendingNotificationRequests { [weak self] existing in
            guard let self = self else { return }
            let dawnIds = existing
                .map { $0.identifier }
                .filter { $0.hasPrefix("dawn-task-") }
            if !dawnIds.isEmpty {
                center.removePendingNotificationRequests(withIdentifiers: dawnIds)
            }

            guard enabled, !items.isEmpty else {
                center.getNotificationSettings { settings in
                    self.sendNotifyEvent([
                        "type": "synced",
                        "count": 0,
                        "status": self.mapAuthorizationStatus(settings.authorizationStatus)
                    ])
                }
                return
            }

            let scheduleAll: () -> Void = {
                let nowMs = Date().timeIntervalSince1970 * 1000.0
                let calendar = Calendar.current
                var scheduledCount = 0

                for item in items.prefix(40) {
                    guard let id = item["id"] as? String,
                          let title = item["title"] as? String,
                          let fireAtMs = item["fireAtMs"] as? Double else { continue }

                    // Skip reminders already more than 45s in the past or already fired
                    let notifId = "dawn-task-\(id)"
                    if fireAtMs < nowMs - 45_000 { continue }
                    if self.deliveredReminderIds.contains(notifId) { continue }

                    let content = UNMutableNotificationContent()
                    content.title = title
                    if let subtitle = item["subtitle"] as? String, !subtitle.isEmpty {
                        content.subtitle = subtitle
                    }
                    if let body = item["body"] as? String, !body.isEmpty {
                        content.body = body
                    }
                    if sound {
                        content.sound = .default
                    }
                    if let taskId = item["taskId"] as? String {
                        content.userInfo = ["taskId": taskId]
                    }

                    let trigger: UNNotificationTrigger
                    if fireAtMs <= nowMs + 1500 {
                        self.deliveredReminderIds.insert(notifId)
                        trigger = UNTimeIntervalNotificationTrigger(timeInterval: 1, repeats: false)
                    } else {
                        let fireDate = Date(timeIntervalSince1970: fireAtMs / 1000.0)
                        let comps = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: fireDate)
                        trigger = UNCalendarNotificationTrigger(dateMatching: comps, repeats: false)
                    }

                    let request = UNNotificationRequest(
                        identifier: notifId,
                        content: content,
                        trigger: trigger
                    )
                    center.add(request, withCompletionHandler: nil)
                    scheduledCount += 1
                }

                self.sendNotifyEvent([
                    "type": "synced",
                    "count": scheduledCount,
                    "status": "authorized"
                ])
            }

            center.getNotificationSettings { settings in
                switch settings.authorizationStatus {
                case .authorized, .provisional:
                    scheduleAll()
                case .notDetermined:
                    center.requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
                        if granted {
                            scheduleAll()
                        } else {
                            self.sendNotifyEvent([
                                "type": "synced",
                                "count": 0,
                                "status": "denied"
                            ])
                        }
                    }
                case .denied:
                    self.sendNotifyEvent([
                        "type": "synced",
                        "count": 0,
                        "status": "denied"
                    ])
                @unknown default:
                    break
                }
            }
        }
    }

    // Always display banner + sound even when Dawn is the active foreground window
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        let notifId = notification.request.identifier
        if notifId.hasPrefix("dawn-task-") {
            deliveredReminderIds.insert(notifId)
        }
        if notification.request.content.sound != nil {
            completionHandler([.banner, .sound, .list])
        } else {
            completionHandler([.banner, .list])
        }
    }

    // Clicking a macOS notification brings Dawn to front and focuses the task
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let taskId = response.notification.request.content.userInfo["taskId"] as? String
        DispatchQueue.main.async { [weak self] in
            self?.showMainWindow()
            if let taskId = taskId,
               let data = try? JSONSerialization.data(withJSONObject: ["type": "clicked", "taskId": taskId]),
               let json = String(data: data, encoding: .utf8) {
                self?.webView?.evaluateJavaScript(
                    "window.__dawnNativeNotify && window.__dawnNativeNotify(\(json));",
                    completionHandler: nil
                )
            }
        }
        completionHandler()
    }

    // MARK: - Media Capture Permissions (WebKit Microphone)

    @available(macOS 12.0, *)
    func webView(
        _ webView: WKWebView,
        requestMediaCapturePermissionFor origin: WKSecurityOrigin,
        initiatedByFrame frame: WKFrameInfo,
        type: WKMediaCaptureType,
        decisionHandler: @escaping (WKPermissionDecision) -> Void
    ) {
        if origin.host == RelayConfig.startURL.host || origin.host == "localhost" || origin.host == "127.0.0.1" {
            decisionHandler(.grant)
        } else {
            decisionHandler(.prompt)
        }
    }

    // MARK: - Navigation & Downloads (.ics)

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }

        // Handle .ics calendar export explicitly as a download
        if url.path.hasSuffix("/ics") || url.pathExtension.lowercased() == "ics" {
            decisionHandler(.download)
            return
        }

        // Keep same-origin or local/about navigations inside the app; open external links in default browser.
        if let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" {
            let allowedHost = RelayConfig.startURL.host
            if url.host != allowedHost && navigationAction.navigationType == .linkActivated {
                NSWorkspace.shared.open(url)
                decisionHandler(.cancel)
                return
            }
        }

        decisionHandler(.allow)
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationResponse: WKNavigationResponse,
        decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        if let httpResponse = navigationResponse.response as? HTTPURLResponse {
            let disposition = (httpResponse.allHeaderFields["Content-Disposition"] as? String)
                ?? (httpResponse.allHeaderFields["content-disposition"] as? String)
                ?? ""
            let mimeType = navigationResponse.response.mimeType?.lowercased() ?? ""
            if disposition.lowercased().contains("attachment") || mimeType == "text/calendar" || !navigationResponse.canShowMIMEType {
                decisionHandler(.download)
                return
            }
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(
        _ download: WKDownload,
        decideDestinationUsing response: URLResponse,
        suggestedFilename: String,
        completionHandler: @escaping (URL?) -> Void
    ) {
        let downloadsDir = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        let safeName = suggestedFilename.isEmpty ? "relay-event.ics" : suggestedFilename
        var destURL = downloadsDir.appendingPathComponent(safeName)

        let base = destURL.deletingPathExtension().lastPathComponent
        let ext = destURL.pathExtension
        var index = 1
        while FileManager.default.fileExists(atPath: destURL.path) {
            let candidate = ext.isEmpty ? "\(base)-\(index)" : "\(base)-\(index).\(ext)"
            destURL = downloadsDir.appendingPathComponent(candidate)
            index += 1
        }

        downloadDestinations[ObjectIdentifier(download)] = destURL
        completionHandler(destURL)
    }

    func downloadDidFinish(_ download: WKDownload) {
        let key = ObjectIdentifier(download)
        if let destURL = downloadDestinations.removeValue(forKey: key) {
            // Open .ics directly in macOS Calendar; reveal other downloads in Finder.
            if destURL.pathExtension.lowercased() == "ics" {
                NSWorkspace.shared.open(destURL)
            } else {
                NSWorkspace.shared.activateFileViewerSelecting([destURL])
            }
        }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloadDestinations.removeValue(forKey: ObjectIdentifier(download))
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url {
            if url.host == RelayConfig.startURL.host {
                webView.load(navigationAction.request)
            } else {
                NSWorkspace.shared.open(url)
            }
        }
        return nil
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let nsError = error as NSError
        // Ignore cancelled navigations (e.g. converted to download or rapid click)
        if nsError.code == NSURLErrorCancelled || nsError.domain == "WebKitErrorDomain" && nsError.code == 102 {
            return
        }
        showOfflineFallback(message: error.localizedDescription)
    }

    private func showOfflineFallback(message: String) {
        let escaped = message
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
        let html = """
        <!doctype html>
        <html lang="zh-CN">
        <head>
          <meta charset="utf-8" />
          <style>
            body {
              margin: 0; height: 100vh; display: flex; align-items: center; justify-content: center;
              background: #111214; color: #eceef2;
              font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
            }
            .card {
              width: 360px; padding: 24px; border-radius: 6px;
              background: #181a1e; border: 1px solid #24272d;
            }
            h1 { margin: 0 0 8px; font-size: 16px; font-weight: 600; }
            p { margin: 0 0 18px; font-size: 13px; color: #9aa0aa; line-height: 1.5; }
            button {
              padding: 7px 14px; border-radius: 4px; border: 1px solid #32363f;
              background: #e4e7ec; color: #111214; font-size: 13px; font-weight: 500; cursor: pointer;
            }
          </style>
        </head>
        <body>
          <div class="card">
            <h1>暂时无法连接到 Dawn</h1>
            <p>\(escaped)</p>
            <button onclick="window.location.href='\(RelayConfig.startURL.absoluteString)'">重新连接</button>
          </div>
        </body>
        </html>
        """
        webView.loadHTMLString(html, baseURL: nil)
    }

    // MARK: - JS Alert / Confirm Support

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = RelayConfig.bundleName
        alert.informativeText = message
        alert.addButton(withTitle: "好")
        alert.beginSheetModal(for: window) { _ in completionHandler() }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = RelayConfig.bundleName
        alert.informativeText = message
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        alert.beginSheetModal(for: window) { response in
            completionHandler(response == .alertFirstButtonReturn)
        }
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = RelayAppDelegate()
app.delegate = delegate
app.run()
