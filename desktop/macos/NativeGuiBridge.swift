import Cocoa
import ApplicationServices
import Network
import ScreenCaptureKit

/// Loopback-only pure atomic macOS GUI Bridge (127.0.0.1:<port>, Bearer Token protected).
/// Zero business logic: exposes only deterministic read/capture/activate/AX/input/E-Stop primitives.
final class NativeGuiBridge {
    private let token: String
    private let estop: EmergencyStopMonitor
    private var listener: NWListener?
    private let queue = DispatchQueue(label: "com.dawn.native-gui-bridge", qos: .userInitiated)
    private(set) var boundPort: UInt16 = 0

    var baseURLString: String? {
        boundPort > 0 ? "http://127.0.0.1:\(boundPort)" : nil
    }

    init(token: String, estop: EmergencyStopMonitor) {
        self.token = token
        self.estop = estop
    }

    func start(preferredPort: UInt16 = 18766) {
        stop()
        if startListener(port: preferredPort) {
            return
        }
        // Fallback to OS-assigned ephemeral loopback port if 18766 is busy
        _ = startListener(port: 0)
    }

    private func startListener(port: UInt16) -> Bool {
        let params = NWParameters.tcp
        params.requiredLocalEndpoint = NWEndpoint.hostPort(
            host: NWEndpoint.Host.ipv4(.loopback),
            port: NWEndpoint.Port(rawValue: port) ?? .any
        )

        guard let nwListener = try? NWListener(using: params) else {
            return false
        }

        let readySem = DispatchSemaphore(value: 0)
        var startedOK = false

        nwListener.stateUpdateHandler = { [weak self] state in
            switch state {
            case .ready:
                if let p = nwListener.port?.rawValue {
                    self?.boundPort = p
                    startedOK = true
                }
                readySem.signal()
            case .failed:
                startedOK = false
                readySem.signal()
            default:
                break
            }
        }

        nwListener.newConnectionHandler = { [weak self] conn in
            self?.handleConnection(conn)
        }

        self.listener = nwListener
        nwListener.start(queue: queue)
        _ = readySem.wait(timeout: .now() + 1.5)
        if !startedOK {
            nwListener.cancel()
            self.listener = nil
            self.boundPort = 0
        }
        return startedOK
    }

    func stop() {
        listener?.cancel()
        listener = nil
        boundPort = 0
    }

    // MARK: - Lightweight HTTP/1.1 Loopback Framing

    private func handleConnection(_ conn: NWConnection) {
        conn.start(queue: queue)
        receiveHTTPRequest(conn: conn, buffer: Data())
    }

    private func receiveHTTPRequest(conn: NWConnection, buffer: Data) {
        conn.receive(minimumIncompleteLength: 1, maximumLength: 1_048_576) { [weak self] data, _, isComplete, error in
            guard let self = self else {
                conn.cancel()
                return
            }
            var acc = buffer
            if let data = data, !data.isEmpty {
                acc.append(data)
            }

            if let headerRange = acc.range(of: Data("\r\n\r\n".utf8)) {
                let headerData = acc[..<headerRange.lowerBound]
                let bodyStart = headerRange.upperBound
                let headerText = String(data: headerData, encoding: .utf8) ?? ""
                let lines = headerText.components(separatedBy: "\r\n")
                var contentLength = 0
                var headers: [String: String] = [:]
                for line in lines.dropFirst() {
                    if let sep = line.firstIndex(of: ":") {
                        let k = line[..<sep].trimmingCharacters(in: .whitespaces).lowercased()
                        let v = line[line.index(after: sep)...].trimmingCharacters(in: .whitespaces)
                        headers[k] = v
                        if k == "content-length", let n = Int(v) {
                            contentLength = n
                        }
                    }
                }

                let currentBodyLen = acc.count - bodyStart
                if currentBodyLen >= contentLength || isComplete || error != nil {
                    let reqLine = lines.first ?? ""
                    let parts = reqLine.split(separator: " ")
                    let method = parts.count > 0 ? String(parts[0]).uppercased() : "GET"
                    let rawPath = parts.count > 1 ? String(parts[1]) : "/"
                    let path = rawPath.split(separator: "?").first.map(String.init) ?? "/"
                    let bodyData = acc[bodyStart..<min(acc.count, bodyStart + max(0, contentLength))]
                    self.dispatchRequest(method: method, path: path, headers: headers, body: Data(bodyData), conn: conn)
                    return
                }
            }

            if isComplete || error != nil || acc.count > 16_000_000 {
                conn.cancel()
                return
            }
            self.receiveHTTPRequest(conn: conn, buffer: acc)
        }
    }

    private func sendJSON(conn: NWConnection, status: Int, statusText: String, payload: [String: Any]) {
        let bodyData = (try? JSONSerialization.data(withJSONObject: payload)) ?? Data("{}".utf8)
        let header = "HTTP/1.1 \(status) \(statusText)\r\n"
            + "Content-Type: application/json; charset=utf-8\r\n"
            + "Content-Length: \(bodyData.count)\r\n"
            + "Connection: close\r\n\r\n"
        var full = Data(header.utf8)
        full.append(bodyData)
        conn.send(content: full, completion: .contentProcessed { _ in
            conn.cancel()
        })
    }

    private func dispatchRequest(
        method: String,
        path: String,
        headers: [String: String],
        body: Data,
        conn: NWConnection
    ) {
        // Strict Bearer Token Auth
        let authHeader = headers["authorization"] ?? ""
        let expected = "Bearer \(token)"
        guard authHeader == expected else {
            sendJSON(conn: conn, status: 401, statusText: "Unauthorized", payload: [
                "ok": false,
                "code": "UNAUTHORIZED",
                "message": "Invalid or missing native bridge token",
            ])
            return
        }

        let jsonBody: [String: Any] = {
            if body.isEmpty { return [:] }
            return (try? JSONSerialization.jsonObject(with: body) as? [String: Any]) ?? [:]
        }()

        switch (method, path) {
        case ("GET", "/native/permissions"):
            let axTrusted = AXIsProcessTrusted()
            let screenTrusted = CGPreflightScreenCaptureAccess()
            sendJSON(conn: conn, status: 200, statusText: "OK", payload: [
                "accessibility": axTrusted,
                "screen_recording": screenTrusted,
                "estop_armed": estop.isArmed,
                "estop_frozen": estop.isFrozen,
            ])

        case ("POST", "/native/open-privacy-settings"):
            let target = (jsonBody["target"] as? String) ?? "accessibility"
            let uri = target == "screen_recording"
                ? "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"
                : "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
            DispatchQueue.main.async {
                if target == "screen_recording" {
                    _ = CGRequestScreenCaptureAccess()
                } else {
                    let opts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
                    _ = AXIsProcessTrustedWithOptions(opts)
                }
                if let url = URL(string: uri) {
                    NSWorkspace.shared.open(url)
                }
            }
            sendJSON(conn: conn, status: 200, statusText: "OK", payload: ["ok": true, "opened": uri])

        case ("POST", "/native/estop/arm"):
            let modeStr = (jsonBody["mode"] as? String) ?? "l3"
            let mode = EmergencyStopMonitor.Mode(rawValue: modeStr) ?? .l3
            estop.arm(mode: mode)
            sendJSON(conn: conn, status: 200, statusText: "OK", payload: [
                "ok": true,
                "armed": true,
                "mode": mode.rawValue,
            ])

        case ("POST", "/native/estop/disarm"):
            estop.disarm()
            sendJSON(conn: conn, status: 200, statusText: "OK", payload: [
                "ok": true,
                "armed": false,
                "frozen": false,
            ])

        case ("POST", "/native/estop/trigger"):
            let reason = (jsonBody["reason"] as? String) ?? "已触发物理急停冻结锁"
            estop.triggerFreeze(reason: reason, notifyEngine: false)
            sendJSON(conn: conn, status: 200, statusText: "OK", payload: [
                "ok": true,
                "frozen": true,
            ])

        case ("POST", "/native/activate-app"):
            if estop.isFrozen {
                sendLocked423(conn: conn)
                return
            }
            let result = handleActivateApp(jsonBody)
            sendJSON(conn: conn, status: result.0, statusText: result.1, payload: result.2)

        case ("POST", "/native/ax-tree"):
            let result = handleAxTree(jsonBody)
            sendJSON(conn: conn, status: result.0, statusText: result.1, payload: result.2)

        case ("POST", "/native/ax-assert"):
            let result = handleAxAssert(jsonBody)
            sendJSON(conn: conn, status: result.0, statusText: result.1, payload: result.2)

        case ("POST", "/native/ax-action"):
            let action = (jsonBody["action"] as? String) ?? ""
            if action != "read_value" && estop.isFrozen {
                sendLocked423(conn: conn)
                return
            }
            let result = handleAxAction(jsonBody)
            sendJSON(conn: conn, status: result.0, statusText: result.1, payload: result.2)

        case ("POST", "/native/input-action"):
            if estop.isFrozen {
                sendLocked423(conn: conn)
                return
            }
            let result = handleInputAction(jsonBody)
            sendJSON(conn: conn, status: result.0, statusText: result.1, payload: result.2)

        case ("POST", "/native/capture-window"):
            handleCaptureWindow(jsonBody) { status, statusText, payload in
                self.sendJSON(conn: conn, status: status, statusText: statusText, payload: payload)
            }

        default:
            sendJSON(conn: conn, status: 404, statusText: "Not Found", payload: [
                "ok": false,
                "code": "NOT_FOUND",
                "message": "Unknown native endpoint: \(path)",
            ])
        }
    }

    private func sendLocked423(conn: NWConnection) {
        sendJSON(conn: conn, status: 423, statusText: "Locked", payload: [
            "ok": false,
            "code": "ESTOP_FROZEN",
            "message": "Emergency Stop is active; all native write actions are locked (423)",
        ])
    }

    // MARK: - Atomic Endpoint 1: activate-app

    private func handleActivateApp(_ body: [String: Any]) -> (Int, String, [String: Any]) {
        let bundleId = (body["bundle_id"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        let appName = (body["app_name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        let waitMs = max(50, min(3000, (body["wait_ms"] as? Int) ?? 350))

        var targetApp: NSRunningApplication?
        DispatchQueue.main.sync {
            let apps = NSWorkspace.shared.runningApplications
            if let bid = bundleId, !bid.isEmpty {
                targetApp = apps.first { $0.bundleIdentifier?.lowercased() == bid.lowercased() }
            }
            if targetApp == nil, let name = appName, !name.isEmpty {
                targetApp = apps.first { ($0.localizedName ?? "").lowercased() == name.lowercased() }
                    ?? apps.first { ($0.localizedName ?? "").lowercased().contains(name.lowercased()) }
            }
            if targetApp == nil, let bid = bundleId, !bid.isEmpty,
               let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bid) {
                let conf = NSWorkspace.OpenConfiguration()
                conf.activates = true
                let openSem = DispatchSemaphore(value: 0)
                NSWorkspace.shared.openApplication(at: url, configuration: conf) { app, _ in
                    targetApp = app
                    openSem.signal()
                }
                _ = openSem.wait(timeout: .now() + 2.0)
            }
            if #available(macOS 14.0, *) {
                targetApp?.activate()
            } else {
                targetApp?.activate(options: [.activateIgnoringOtherApps])
            }
        }

        guard let app = targetApp else {
            return (404, "Not Found", [
                "ok": false,
                "code": "APP_NOT_FOUND",
                "message": "Target application not running or not found",
            ])
        }

        Thread.sleep(forTimeInterval: Double(waitMs) / 1000.0)
        let info = mainWindowInfo(pid: app.processIdentifier)
        return (200, "OK", [
            "ok": true,
            "app_name": app.localizedName ?? "",
            "bundle_id": app.bundleIdentifier ?? "",
            "pid": Int(app.processIdentifier),
            "window_title": info.title,
            "bounds": rectToDict(info.bounds),
        ])
    }

    // MARK: - Atomic Endpoint 2: ax-tree

    private func handleAxTree(_ body: [String: Any]) -> (Int, String, [String: Any]) {
        guard AXIsProcessTrusted() else {
            return (403, "Forbidden", [
                "ok": false,
                "code": "ACCESSIBILITY_PERMISSION_REQUIRED",
                "message": "macOS Accessibility permission is required for ax-tree",
            ])
        }

        let pid = resolveTargetPid(body["pid"] as? Int)
        guard pid > 0 else {
            return (404, "Not Found", ["ok": false, "code": "NO_TARGET_APP", "message": "No foreground app found"])
        }
        let maxDepth = max(1, min(8, (body["max_depth"] as? Int) ?? 4))
        let maxNodes = max(10, min(300, (body["max_nodes"] as? Int) ?? 120))
        let roleFilter = Set((body["roles"] as? [String]) ?? [])

        let appName = NSRunningApplication(processIdentifier: pid)?.localizedName ?? ""
        let appElem = AXUIElementCreateApplication(pid)
        let winElem = focusedOrMainWindow(of: appElem) ?? appElem
        let winInfo = mainWindowInfo(pid: pid)

        var nodes: [[String: Any]] = []
        collectAxNodes(
            element: winElem,
            path: "0",
            depth: 0,
            maxDepth: maxDepth,
            maxNodes: maxNodes,
            roleFilter: roleFilter,
            out: &nodes
        )

        return (200, "OK", [
            "ok": true,
            "pid": Int(pid),
            "app_name": appName,
            "window_title": winInfo.title,
            "bounds": rectToDict(winInfo.bounds),
            "nodes": nodes,
        ])
    }

    // MARK: - Atomic Endpoint 3: ax-assert

    private func handleAxAssert(_ body: [String: Any]) -> (Int, String, [String: Any]) {
        guard AXIsProcessTrusted() else {
            return (403, "Forbidden", [
                "ok": false,
                "code": "ACCESSIBILITY_PERMISSION_REQUIRED",
                "message": "macOS Accessibility permission is required for ax-assert",
            ])
        }

        let pid = resolveTargetPid(body["pid"] as? Int)
        let actualApp = NSRunningApplication(processIdentifier: pid)?.localizedName ?? ""
        let winInfo = mainWindowInfo(pid: pid)
        let actualTitle = winInfo.title

        var failures: [String] = []
        var matchedCount = 0

        if let expectedApp = body["app_name_contains"] as? String, !expectedApp.isEmpty {
            if actualApp.lowercased().contains(expectedApp.lowercased()) {
                matchedCount += 1
            } else {
                failures.append("App name '\(actualApp)' does not contain '\(expectedApp)'")
            }
        }

        if let expectedTitle = body["window_title_contains"] as? String, !expectedTitle.isEmpty {
            if actualTitle.lowercased().contains(expectedTitle.lowercased()) {
                matchedCount += 1
            } else {
                failures.append("Window title '\(actualTitle)' does not contain '\(expectedTitle)'")
            }
        }

        if let mustExist = body["must_exist"] as? [[String: Any]], !mustExist.isEmpty, pid > 0 {
            let appElem = AXUIElementCreateApplication(pid)
            let winElem = focusedOrMainWindow(of: appElem) ?? appElem
            var flat: [(AXUIElement, [String: Any])] = []
            collectAxElements(element: winElem, path: "0", depth: 0, maxDepth: 5, maxNodes: 200, out: &flat)

            for rule in mustExist {
                let roleReq = (rule["role"] as? String)?.lowercased()
                let titleReq = (rule["title_contains"] as? String)?.lowercased()
                let valReq = (rule["value_contains"] as? String)?.lowercased()
                let hit = flat.contains { _, info in
                    let r = (info["role"] as? String ?? "").lowercased()
                    let t = ((info["title"] as? String ?? "") + " " + (info["description"] as? String ?? "")).lowercased()
                    let v = (info["value"] as? String ?? "").lowercased()
                    if let rr = roleReq, !rr.isEmpty, r != rr { return false }
                    if let tr = titleReq, !tr.isEmpty, !t.contains(tr) { return false }
                    if let vr = valReq, !vr.isEmpty, !v.contains(vr) { return false }
                    return true
                }
                if hit {
                    matchedCount += 1
                } else {
                    failures.append("Required AX element not found: \(rule)")
                }
            }
        }

        return (200, "OK", [
            "passed": failures.isEmpty,
            "actual_app": actualApp,
            "actual_window_title": actualTitle,
            "matched_count": matchedCount,
            "failures": failures,
        ])
    }

    // MARK: - Atomic Endpoint 4: ax-action

    private func handleAxAction(_ body: [String: Any]) -> (Int, String, [String: Any]) {
        guard AXIsProcessTrusted() else {
            return (403, "Forbidden", [
                "ok": false,
                "code": "ACCESSIBILITY_PERMISSION_REQUIRED",
                "message": "macOS Accessibility permission is required for ax-action",
            ])
        }

        let pid = resolveTargetPid(body["pid"] as? Int)
        guard pid > 0 else {
            return (404, "Not Found", ["ok": false, "code": "NO_TARGET_APP", "message": "No target app"])
        }
        let action = (body["action"] as? String) ?? "press"
        let nodePath = body["node_path"] as? String
        let match = body["match"] as? [String: Any]
        let value = body["value"] as? String
        let readbackVerify = (body["readback_verify"] as? Bool) ?? false

        let appElem = AXUIElementCreateApplication(pid)
        let root = focusedOrMainWindow(of: appElem) ?? appElem
        var flat: [(AXUIElement, [String: Any])] = []
        collectAxElements(element: root, path: "0", depth: 0, maxDepth: 6, maxNodes: 240, out: &flat)

        var targetElement: AXUIElement?
        if let np = nodePath, !np.isEmpty {
            targetElement = flat.first { ($0.1["node_id"] as? String) == np }?.0
        } else if let m = match {
            let roleReq = (m["role"] as? String)?.lowercased()
            let titleExact = (m["title"] as? String)?.lowercased()
            let titleContains = (m["title_contains"] as? String)?.lowercased()
            let idx = (m["index"] as? Int) ?? 0
            let candidates = flat.filter { _, info in
                let r = (info["role"] as? String ?? "").lowercased()
                let t = (info["title"] as? String ?? "").lowercased()
                let d = (info["description"] as? String ?? "").lowercased()
                if let rr = roleReq, !rr.isEmpty, r != rr { return false }
                if let te = titleExact, !te.isEmpty, t != te && d != te { return false }
                if let tc = titleContains, !tc.isEmpty, !t.contains(tc) && !d.contains(tc) { return false }
                return true
            }
            if idx >= 0 && idx < candidates.count {
                targetElement = candidates[idx].0
            }
        }

        guard let elem = targetElement else {
            return (404, "Not Found", [
                "ok": false,
                "code": "AX_NODE_NOT_FOUND",
                "message": "No AX element matched the given selector",
            ])
        }

        switch action {
        case "press":
            let err = AXUIElementPerformAction(elem, kAXPressAction as CFString)
            if err != .success {
                return (500, "Internal Server Error", [
                    "ok": false,
                    "code": "AX_PRESS_FAILED",
                    "message": "AXPress failed with code \(err.rawValue)",
                ])
            }
            return (200, "OK", ["ok": true, "action": "press"])

        case "focus":
            let err = AXUIElementSetAttributeValue(elem, kAXFocusedAttribute as CFString, kCFBooleanTrue)
            return (200, "OK", ["ok": err == .success, "action": "focus"])

        case "read_value":
            let readVal = axStringAttr(elem, kAXValueAttribute) ?? ""
            return (200, "OK", ["ok": true, "action": "read_value", "readback_value": readVal])

        case "set_value":
            let valStr = value ?? ""
            let err = AXUIElementSetAttributeValue(elem, kAXValueAttribute as CFString, valStr as CFTypeRef)
            var payload: [String: Any] = ["ok": err == .success, "action": "set_value"]
            if readbackVerify {
                let actual = axStringAttr(elem, kAXValueAttribute) ?? ""
                payload["readback_value"] = actual
                payload["readback_matched"] = (actual == valStr)
                if actual != valStr {
                    payload["ok"] = false
                }
            }
            return (200, "OK", payload)

        default:
            return (400, "Bad Request", ["ok": false, "code": "INVALID_ACTION", "message": "Unsupported ax-action: \(action)"])
        }
    }

    // MARK: - Atomic Endpoint 5: input-action (with clipboard-safe Chinese paste_text)

    private func handleInputAction(_ body: [String: Any]) -> (Int, String, [String: Any]) {
        guard AXIsProcessTrusted() else {
            return (403, "Forbidden", [
                "ok": false,
                "code": "ACCESSIBILITY_PERMISSION_REQUIRED",
                "message": "macOS Accessibility permission is required for input-action",
            ])
        }

        let action = (body["action"] as? String) ?? ""
        switch action {
        case "click", "double_click", "right_click":
            let rx = (body["rx"] as? Double) ?? 0.5
            let ry = (body["ry"] as? Double) ?? 0.5
            let useFront = (body["use_front_window"] as? Bool) ?? true
            let pt = resolveScreenPoint(rx: rx, ry: ry, useFrontWindow: useFront)
            postMouseClick(at: pt, kind: action)
            return (200, "OK", ["ok": true, "action": action, "x": pt.x, "y": pt.y])

        case "scroll":
            let rx = (body["rx"] as? Double) ?? 0.5
            let ry = (body["ry"] as? Double) ?? 0.5
            let dx = Int32((body["dx"] as? Int) ?? 0)
            let dy = Int32((body["dy"] as? Int) ?? -120)
            let pt = resolveScreenPoint(rx: rx, ry: ry, useFrontWindow: true)
            if let move = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: pt, mouseButton: .left) {
                move.setIntegerValueField(.eventSourceUserData, value: EmergencyStopMonitor.syntheticEventMagic)
                move.post(tap: .cghidEventTap)
            }
            if let scroll = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: dy, wheel2: dx, wheel3: 0) {
                scroll.setIntegerValueField(.eventSourceUserData, value: EmergencyStopMonitor.syntheticEventMagic)
                scroll.post(tap: .cghidEventTap)
            }
            return (200, "OK", ["ok": true, "action": "scroll"])

        case "hotkey":
            let keys = (body["keys"] as? [String]) ?? []
            guard !keys.isEmpty else {
                return (400, "Bad Request", ["ok": false, "code": "EMPTY_KEYS", "message": "keys cannot be empty"])
            }
            postHotkey(keys)
            return (200, "OK", ["ok": true, "action": "hotkey", "keys": keys])

        case "paste_text":
            let text = (body["text"] as? String) ?? ""
            let restoreClipboard = (body["restore_clipboard"] as? Bool) ?? true
            performSafePasteText(text: text, restoreClipboard: restoreClipboard)
            return (200, "OK", ["ok": true, "action": "paste_text", "length": text.count, "restored": restoreClipboard])

        default:
            return (400, "Bad Request", ["ok": false, "code": "INVALID_INPUT_ACTION", "message": "Unsupported input action: \(action)"])
        }
    }

    private func performSafePasteText(text: String, restoreClipboard: Bool) {
        var savedItems: [[NSPasteboard.PasteboardType: Data]] = []
        DispatchQueue.main.sync {
            let pb = NSPasteboard.general
            if restoreClipboard {
                for item in pb.pasteboardItems ?? [] {
                    var dict: [NSPasteboard.PasteboardType: Data] = [:]
                    for type in item.types {
                        if let d = item.data(forType: type) {
                            dict[type] = d
                        }
                    }
                    if !dict.isEmpty {
                        savedItems.append(dict)
                    }
                }
            }
            pb.clearContents()
            pb.setString(text, forType: .string)
        }

        // Send Cmd+V stamped with DAWN magic tag
        postHotkey(["cmd", "v"])
        // Wait 120ms so target app reads pasteboard before restoring original clipboard
        Thread.sleep(forTimeInterval: 0.14)

        if restoreClipboard {
            DispatchQueue.main.sync {
                let pb = NSPasteboard.general
                pb.clearContents()
                if !savedItems.isEmpty {
                    let restored: [NSPasteboardItem] = savedItems.map { dict in
                        let item = NSPasteboardItem()
                        for (t, d) in dict {
                            item.setData(d, forType: t)
                        }
                        return item
                    }
                    pb.writeObjects(restored)
                }
            }
        }
    }

    // MARK: - Atomic Endpoint 6: capture-window (Single-window ScreenCaptureKit)

    private func handleCaptureWindow(
        _ body: [String: Any],
        completion: @escaping (Int, String, [String: Any]) -> Void
    ) {
        guard CGPreflightScreenCaptureAccess() else {
            completion(403, "Forbidden", [
                "ok": false,
                "code": "SCREEN_RECORDING_PERMISSION_REQUIRED",
                "message": "macOS Screen Recording permission is required for single-window capture",
            ])
            return
        }

        let targetPid = resolveTargetPid(body["pid"] as? Int)
        let appNameReq = (body["app_name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        let maxWidth = max(320, min(2560, (body["max_width"] as? Int) ?? 1440))

        if #available(macOS 14.0, *) {
            Task {
                do {
                    let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
                    let candidates = content.windows.filter { w in
                        w.frame.width >= 100 && w.frame.height >= 80 && w.windowLayer == 0
                    }

                    var matched: SCWindow?
                    if let name = appNameReq, !name.isEmpty {
                        matched = candidates.first {
                            ($0.owningApplication?.applicationName ?? "").lowercased().contains(name.lowercased())
                        }
                    }
                    if matched == nil && targetPid > 0 {
                        matched = candidates.first { $0.owningApplication?.processID == targetPid }
                    }
                    if matched == nil {
                        matched = candidates.first
                    }

                    guard let win = matched else {
                        completion(404, "Not Found", [
                            "ok": false,
                            "code": "WINDOW_NOT_FOUND",
                            "message": "No capturable single window found",
                        ])
                        return
                    }

                    let filter = SCContentFilter(desktopIndependentWindow: win)
                    let cfg = SCStreamConfiguration()
                    let scale = min(1.0, Double(maxWidth) / max(1.0, Double(win.frame.width)))
                    cfg.width = max(1, Int(Double(win.frame.width) * scale))
                    cfg.height = max(1, Int(Double(win.frame.height) * scale))
                    cfg.showsCursor = false

                    let cgImage = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: cfg)
                    let rep = NSBitmapImageRep(cgImage: cgImage)
                    guard let pngData = rep.representation(using: .png, properties: [:]) else {
                        completion(500, "Internal Server Error", [
                            "ok": false,
                            "code": "PNG_ENCODE_FAILED",
                            "message": "Failed to encode screenshot as PNG",
                        ])
                        return
                    }

                    completion(200, "OK", [
                        "ok": true,
                        "app_name": win.owningApplication?.applicationName ?? "",
                        "window_title": win.title ?? "",
                        "bounds": rectToDict(win.frame),
                        "image_width": cgImage.width,
                        "image_height": cgImage.height,
                        "image_base64": pngData.base64EncodedString(),
                    ])
                } catch {
                    completion(500, "Internal Server Error", [
                        "ok": false,
                        "code": "CAPTURE_FAILED",
                        "message": error.localizedDescription,
                    ])
                }
            }
        } else {
            completion(501, "Not Implemented", [
                "ok": false,
                "code": "MACOS_14_REQUIRED",
                "message": "Single-window ScreenCaptureKit screenshot requires macOS 14+",
            ])
        }
    }

    // MARK: - AX & CGEvent Helpers

    private func resolveTargetPid(_ explicitPid: Int?) -> pid_t {
        if let p = explicitPid, p > 0 {
            return pid_t(p)
        }
        var frontPid: pid_t = 0
        DispatchQueue.main.sync {
            frontPid = NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0
        }
        return frontPid
    }

    private func focusedOrMainWindow(of appElem: AXUIElement) -> AXUIElement? {
        var value: CFTypeRef?
        if AXUIElementCopyAttributeValue(appElem, kAXFocusedWindowAttribute as CFString, &value) == .success,
           let v = value, CFGetTypeID(v) == AXUIElementGetTypeID() {
            return (v as! AXUIElement)
        }
        if AXUIElementCopyAttributeValue(appElem, kAXMainWindowAttribute as CFString, &value) == .success,
           let v = value, CFGetTypeID(v) == AXUIElementGetTypeID() {
            return (v as! AXUIElement)
        }
        return nil
    }

    private func mainWindowInfo(pid: pid_t) -> (title: String, bounds: CGRect) {
        guard pid > 0, AXIsProcessTrusted() else {
            return ("", .zero)
        }
        let appElem = AXUIElementCreateApplication(pid)
        guard let win = focusedOrMainWindow(of: appElem) else {
            return ("", .zero)
        }
        let title = axStringAttr(win, kAXTitleAttribute) ?? ""
        let frame = axFrame(of: win)
        return (title, frame)
    }

    private func axStringAttr(_ elem: AXUIElement, _ attr: String) -> String? {
        var val: CFTypeRef?
        guard AXUIElementCopyAttributeValue(elem, attr as CFString, &val) == .success, let v = val else {
            return nil
        }
        if let s = v as? String { return s }
        if let n = v as? NSNumber { return n.stringValue }
        return nil
    }

    private func axBoolAttr(_ elem: AXUIElement, _ attr: String) -> Bool {
        var val: CFTypeRef?
        guard AXUIElementCopyAttributeValue(elem, attr as CFString, &val) == .success, let b = val as? Bool else {
            return false
        }
        return b
    }

    private func axFrame(of elem: AXUIElement) -> CGRect {
        var posVal: CFTypeRef?
        var sizeVal: CFTypeRef?
        var pt = CGPoint.zero
        var sz = CGSize.zero
        if AXUIElementCopyAttributeValue(elem, kAXPositionAttribute as CFString, &posVal) == .success,
           let pv = posVal, CFGetTypeID(pv) == AXValueGetTypeID() {
            AXValueGetValue(pv as! AXValue, .cgPoint, &pt)
        }
        if AXUIElementCopyAttributeValue(elem, kAXSizeAttribute as CFString, &sizeVal) == .success,
           let sv = sizeVal, CFGetTypeID(sv) == AXValueGetTypeID() {
            AXValueGetValue(sv as! AXValue, .cgSize, &sz)
        }
        return CGRect(origin: pt, size: sz)
    }

    private func axActions(of elem: AXUIElement) -> [String] {
        var names: CFArray?
        guard AXUIElementCopyActionNames(elem, &names) == .success, let arr = names as? [String] else {
            return []
        }
        return arr
    }

    private func axChildren(of elem: AXUIElement) -> [AXUIElement] {
        var val: CFTypeRef?
        guard AXUIElementCopyAttributeValue(elem, kAXChildrenAttribute as CFString, &val) == .success,
              let arr = val as? [AXUIElement] else {
            return []
        }
        return arr
    }

    private func nodeDict(element: AXUIElement, path: String) -> [String: Any] {
        let frame = axFrame(of: element)
        return [
            "node_id": path,
            "role": axStringAttr(element, kAXRoleAttribute) ?? "",
            "subrole": axStringAttr(element, kAXSubroleAttribute) ?? "",
            "title": axStringAttr(element, kAXTitleAttribute) ?? "",
            "description": axStringAttr(element, kAXDescriptionAttribute) ?? "",
            "value": (axStringAttr(element, kAXValueAttribute) ?? "").prefix(160).description,
            "enabled": axBoolAttr(element, kAXEnabledAttribute),
            "focused": axBoolAttr(element, kAXFocusedAttribute),
            "frame": rectToDict(frame),
            "actions": axActions(of: element),
        ]
    }

    private func collectAxNodes(
        element: AXUIElement,
        path: String,
        depth: Int,
        maxDepth: Int,
        maxNodes: Int,
        roleFilter: Set<String>,
        out: inout [[String: Any]]
    ) {
        if out.count >= maxNodes || depth > maxDepth { return }
        let frame = axFrame(of: element)
        let role = axStringAttr(element, kAXRoleAttribute) ?? ""
        if (frame.width > 0 && frame.height > 0) || depth == 0 {
            if roleFilter.isEmpty || roleFilter.contains(role) {
                out.append(nodeDict(element: element, path: path))
            }
        }
        if depth == maxDepth { return }
        for (idx, child) in axChildren(of: element).enumerated() {
            if out.count >= maxNodes { break }
            collectAxNodes(
                element: child,
                path: "\(path).\(idx)",
                depth: depth + 1,
                maxDepth: maxDepth,
                maxNodes: maxNodes,
                roleFilter: roleFilter,
                out: &out
            )
        }
    }

    private func collectAxElements(
        element: AXUIElement,
        path: String,
        depth: Int,
        maxDepth: Int,
        maxNodes: Int,
        out: inout [(AXUIElement, [String: Any])]
    ) {
        if out.count >= maxNodes || depth > maxDepth { return }
        out.append((element, nodeDict(element: element, path: path)))
        if depth == maxDepth { return }
        for (idx, child) in axChildren(of: element).enumerated() {
            if out.count >= maxNodes { break }
            collectAxElements(element: child, path: "\(path).\(idx)", depth: depth + 1, maxDepth: maxDepth, maxNodes: maxNodes, out: &out)
        }
    }

    private func resolveScreenPoint(rx: Double, ry: Double, useFrontWindow: Bool) -> CGPoint {
        let clampedX = max(0.0, min(1.0, rx))
        let clampedY = max(0.0, min(1.0, ry))
        if useFrontWindow {
            let pid = resolveTargetPid(nil)
            let bounds = mainWindowInfo(pid: pid).bounds
            if bounds.width > 10 && bounds.height > 10 {
                return CGPoint(
                    x: bounds.origin.x + bounds.width * clampedX,
                    y: bounds.origin.y + bounds.height * clampedY
                )
            }
        }
        let mainBounds = CGDisplayBounds(CGMainDisplayID())
        return CGPoint(
            x: mainBounds.origin.x + mainBounds.width * clampedX,
            y: mainBounds.origin.y + mainBounds.height * clampedY
        )
    }

    private func postMouseClick(at pt: CGPoint, kind: String) {
        let isRight = kind == "right_click"
        let downType: CGEventType = isRight ? .rightMouseDown : .leftMouseDown
        let upType: CGEventType = isRight ? .rightMouseUp : .leftMouseUp
        let button: CGMouseButton = isRight ? .right : .left
        let clicks = (kind == "double_click") ? 2 : 1

        if let move = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: pt, mouseButton: .left) {
            move.setIntegerValueField(.eventSourceUserData, value: EmergencyStopMonitor.syntheticEventMagic)
            move.post(tap: .cghidEventTap)
        }
        for clickIndex in 1...clicks {
            if let down = CGEvent(mouseEventSource: nil, mouseType: downType, mouseCursorPosition: pt, mouseButton: button),
               let up = CGEvent(mouseEventSource: nil, mouseType: upType, mouseCursorPosition: pt, mouseButton: button) {
                down.setIntegerValueField(.mouseEventClickState, value: Int64(clickIndex))
                up.setIntegerValueField(.mouseEventClickState, value: Int64(clickIndex))
                down.setIntegerValueField(.eventSourceUserData, value: EmergencyStopMonitor.syntheticEventMagic)
                up.setIntegerValueField(.eventSourceUserData, value: EmergencyStopMonitor.syntheticEventMagic)
                down.post(tap: .cghidEventTap)
                up.post(tap: .cghidEventTap)
            }
        }
    }

    private func postHotkey(_ keys: [String]) {
        var flags: CGEventFlags = []
        var keyCode: CGKeyCode?
        for raw in keys {
            let k = raw.lowercased().trimmingCharacters(in: .whitespaces)
            switch k {
            case "cmd", "command", "meta": flags.insert(.maskCommand)
            case "ctrl", "control": flags.insert(.maskControl)
            case "opt", "option", "alt": flags.insert(.maskAlternate)
            case "shift": flags.insert(.maskShift)
            default:
                if let code = mapKeyCode(k) {
                    keyCode = code
                }
            }
        }
        guard let code = keyCode else { return }
        if let down = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true),
           let up = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false) {
            down.flags = flags
            up.flags = flags
            down.setIntegerValueField(.eventSourceUserData, value: EmergencyStopMonitor.syntheticEventMagic)
            up.setIntegerValueField(.eventSourceUserData, value: EmergencyStopMonitor.syntheticEventMagic)
            down.post(tap: .cghidEventTap)
            up.post(tap: .cghidEventTap)
        }
    }

    private func mapKeyCode(_ key: String) -> CGKeyCode? {
        let table: [String: CGKeyCode] = [
            "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
            "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17,
            "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "9": 25, "7": 26, "8": 28, "0": 29,
            "o": 31, "u": 32, "i": 34, "p": 35, "enter": 36, "return": 36,
            "l": 37, "j": 38, "k": 40, "n": 45, "m": 46, "tab": 48, "space": 49,
            "backspace": 51, "delete": 51, "esc": 53, "escape": 53,
            "left": 123, "right": 124, "down": 125, "up": 126,
        ]
        return table[key]
    }

    private func rectToDict(_ r: CGRect) -> [String: Double] {
        [
            "x": Double(r.origin.x),
            "y": Double(r.origin.y),
            "width": Double(r.size.width),
            "height": Double(r.size.height),
        ]
    }
}
