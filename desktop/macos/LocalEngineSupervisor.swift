import Cocoa
import Security

enum RelayConfig {
    static let defaultURLString = "https://relay-two-alpha.vercel.app"
    static let bundleName = "Nova"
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

final class LocalEngineSupervisor {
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
    var nativeBridgeURL: String?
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

    var dawnDataFolderURL: URL {
        let home = FileManager.default.homeDirectoryForCurrentUser
        let dawnDir = home.appendingPathComponent(".dawn", isDirectory: true)
        try? FileManager.default.createDirectory(at: dawnDir, withIntermediateDirectories: true)
        return dawnDir
    }

    private func resolveEngineExecutable() -> (python: URL, script: URL)? {
        let fm = FileManager.default
        let env = ProcessInfo.processInfo.environment

        if let customPy = env["DAWN_ENGINE_PYTHON"], !customPy.isEmpty,
           fm.isExecutableFile(atPath: customPy) {
            let pyURL = URL(fileURLWithPath: customPy)
            if let customScript = env["DAWN_ENGINE_SCRIPT"], !customScript.isEmpty,
               fm.fileExists(atPath: customScript) {
                return (pyURL, URL(fileURLWithPath: customScript))
            }
            let engineRoot = pyURL
                .deletingLastPathComponent()
                .deletingLastPathComponent()
                .deletingLastPathComponent()
            let scriptURL = engineRoot.appendingPathComponent("run.py")
            if fm.fileExists(atPath: scriptURL.path) {
                return (pyURL, scriptURL)
            }
        }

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

    var pidFileURL: URL {
        return dawnDataFolderURL.appendingPathComponent("local-engine.pid", isDirectory: false)
    }

    private func isEngineProcess(_ pid: pid_t) -> Bool {
        guard pid > 1, kill(pid, 0) == 0 else { return false }
        let check = Process()
        check.executableURL = URL(fileURLWithPath: "/bin/ps")
        check.arguments = ["-p", String(pid), "-o", "command="]
        let pipe = Pipe()
        check.standardOutput = pipe
        check.standardError = FileHandle.nullDevice
        do {
            try check.run()
            check.waitUntilExit()
            let data = pipe.fileHandleForReading.readDataToEndOfFile()
            let cmd = String(data: data, encoding: .utf8) ?? ""
            return cmd.contains("run.py") && (cmd.contains("local-engine") || cmd.contains("Application Support/Dawn/engine"))
        } catch {
            return false
        }
    }

    private func terminatePidGracefully(_ pid: pid_t) {
        guard pid > 1, kill(pid, 0) == 0 else { return }
        kill(pid, SIGTERM)
        let deadline = Date().addingTimeInterval(1.2)
        while kill(pid, 0) == 0 && Date() < deadline {
            Thread.sleep(forTimeInterval: 0.05)
        }
        if kill(pid, 0) == 0 {
            kill(pid, SIGKILL)
            Thread.sleep(forTimeInterval: 0.1)
        }
    }

    /// Reclaims any orphaned local-engine sidecar left behind after a crash,
    /// force-quit, or upgrade so the new Nova instance never hits a stale-token
    /// port conflict on 127.0.0.1:<port>.
    private func cleanupOrphanedEngine() {
        var candidatePids = Set<pid_t>()

        if let rawPid = try? String(contentsOf: pidFileURL, encoding: .utf8)
            .trimmingCharacters(in: .whitespacesAndNewlines),
           let parsed = pid_t(rawPid), parsed > 1 {
            candidatePids.insert(parsed)
        }

        let lsof = Process()
        lsof.executableURL = URL(fileURLWithPath: "/usr/sbin/lsof")
        lsof.arguments = ["-nP", "-tiTCP:\(port)", "-sTCP:LISTEN"]
        let pipe = Pipe()
        lsof.standardOutput = pipe
        lsof.standardError = FileHandle.nullDevice
        if (try? lsof.run()) != nil {
            lsof.waitUntilExit()
            let out = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
            for line in out.split(whereSeparator: \.isNewline) {
                if let parsed = pid_t(line.trimmingCharacters(in: .whitespaces)), parsed > 1 {
                    candidatePids.insert(parsed)
                }
            }
        }

        for pid in candidatePids {
            if isEngineProcess(pid) {
                terminatePidGracefully(pid)
            }
        }
        try? FileManager.default.removeItem(at: pidFileURL)
    }

    func start() {
        stop()
        cleanupOrphanedEngine()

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
        if let nativeURL = nativeBridgeURL, !nativeURL.isEmpty {
            env["DAWN_NATIVE_BRIDGE_URL"] = nativeURL
        }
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
            try? "\(proc.processIdentifier)\n".write(to: pidFileURL, atomically: true, encoding: .utf8)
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
        try? FileManager.default.removeItem(at: pidFileURL)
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

    func openDawnDataFolder() {
        NSWorkspace.shared.open(dawnDataFolderURL)
    }
}
