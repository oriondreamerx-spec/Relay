import Cocoa
import WebKit

/// Pure-atomic loopback transport bridge between WKWebView (HTTPS cloud UI)
/// and the local Python skill engine (http://127.0.0.1:<port>, ws://127.0.0.1:<port>).
///
/// Why this exists:
/// macOS WebKit blocks HTTPS -> http://127.0.0.1 / ws://127.0.0.1 requests as
/// mixed content before they leave the browser process. Routing loopback HTTP
/// and WebSocket frames through WKScriptMessageHandler(WithReply) + a proxy-free
/// URLSession eliminates mixed-content blocks, CORS/PNA friction, and Clash/VPN
/// proxy hijacking while keeping the Swift shell strictly business-logic free.
final class LocalBridgeTransport: NSObject, WKScriptMessageHandler, WKScriptMessageHandlerWithReply, URLSessionWebSocketDelegate {
    private let port: Int
    private let bridgeToken: String
    weak var webView: WKWebView?

    private lazy var httpSession: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.connectionProxyDictionary = [:]
        cfg.requestCachePolicy = .reloadIgnoringLocalCacheData
        cfg.urlCache = nil
        cfg.httpCookieStorage = nil
        cfg.timeoutIntervalForRequest = 60
        cfg.timeoutIntervalForResource = 180
        return URLSession(configuration: cfg)
    }()

    private lazy var wsSession: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.connectionProxyDictionary = [:]
        cfg.requestCachePolicy = .reloadIgnoringLocalCacheData
        cfg.urlCache = nil
        cfg.httpCookieStorage = nil
        return URLSession(configuration: cfg, delegate: self, delegateQueue: nil)
    }()

    private let wsLock = NSLock()
    private var wsTasksById: [String: URLSessionWebSocketTask] = [:]
    private var wsIdByTaskId: [Int: String] = [:]

    init(port: Int, bridgeToken: String) {
        self.port = port
        self.bridgeToken = bridgeToken
        super.init()
    }

    private func isAllowedFrame(_ frameInfo: WKFrameInfo) -> Bool {
        guard frameInfo.isMainFrame else { return false }
        let sec = frameInfo.securityOrigin
        let origin: String
        if sec.port > 0 {
            origin = "\(sec.protocol)://\(sec.host):\(sec.port)"
        } else {
            origin = "\(sec.protocol)://\(sec.host)"
        }
        return RelayConfig.allowedBridgeOrigins.contains(origin)
    }

    // MARK: - HTTP Proxy (WKScriptMessageHandlerWithReply: "dawnBridgeFetch")

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        guard message.name == "dawnBridgeFetch" else {
            replyHandler(nil, "UNKNOWN_HANDLER")
            return
        }
        guard isAllowedFrame(message.frameInfo) else {
            replyHandler([
                "ok": false,
                "status": 403,
                "bodyText": "",
                "error": "ORIGIN_NOT_ALLOWED"
            ], nil)
            return
        }
        guard let reqDict = message.body as? [String: Any],
              let path = reqDict["path"] as? String,
              path.hasPrefix("/"),
              !path.hasPrefix("//"),
              let url = URL(string: "http://127.0.0.1:\(port)\(path)") else {
            replyHandler([
                "ok": false,
                "status": 400,
                "bodyText": "",
                "error": "INVALID_LOCAL_PATH"
            ], nil)
            return
        }

        let method = ((reqDict["method"] as? String) ?? "GET").uppercased()
        let timeoutMs = (reqDict["timeoutMs"] as? NSNumber)?.doubleValue ?? 30_000
        let timeoutSec = min(max(timeoutMs / 1000.0, 2.0), 120.0)

        var urlRequest = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeoutSec)
        urlRequest.httpMethod = method

        var hasAuthHeader = false
        if let headers = reqDict["headers"] as? [String: String] {
            for (k, v) in headers {
                let lower = k.lowercased()
                if lower == "host" || lower == "content-length" || lower == "connection" {
                    continue
                }
                if lower == "authorization" {
                    hasAuthHeader = true
                }
                urlRequest.setValue(v, forHTTPHeaderField: k)
            }
        }
        if !hasAuthHeader {
            urlRequest.setValue("Bearer \(bridgeToken)", forHTTPHeaderField: "Authorization")
        }

        if let bodyStr = reqDict["body"] as? String {
            urlRequest.httpBody = bodyStr.data(using: .utf8)
            if urlRequest.value(forHTTPHeaderField: "Content-Type") == nil {
                urlRequest.setValue("application/json", forHTTPHeaderField: "Content-Type")
            }
        }

        let task = httpSession.dataTask(with: urlRequest) { data, response, error in
            if let error = error {
                DispatchQueue.main.async {
                    replyHandler([
                        "ok": false,
                        "status": 0,
                        "bodyText": "",
                        "error": error.localizedDescription
                    ], nil)
                }
                return
            }
            let statusCode = (response as? HTTPURLResponse)?.statusCode ?? 0
            let bodyText = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
            DispatchQueue.main.async {
                replyHandler([
                    "ok": (200...299).contains(statusCode),
                    "status": statusCode,
                    "bodyText": bodyText
                ], nil)
            }
        }
        task.resume()
    }

    // MARK: - WebSocket Proxy (WKScriptMessageHandler: "dawnBridgeWs")

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "dawnBridgeWs" else { return }
        guard isAllowedFrame(message.frameInfo) else { return }
        guard let req = message.body as? [String: Any],
              let action = req["action"] as? String,
              let id = req["id"] as? String,
              !id.isEmpty else { return }

        switch action {
        case "connect":
            openWebSocket(id: id)
        case "send":
            if let text = req["data"] as? String {
                sendWebSocketText(id: id, text: text)
            }
        case "close":
            closeWebSocket(id: id)
        default:
            break
        }
    }

    private func openWebSocket(id: String) {
        closeWebSocket(id: id, silent: true)

        guard let encodedToken = bridgeToken.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed),
              let url = URL(string: "ws://127.0.0.1:\(port)/ws/execution?token=\(encodedToken)") else {
            dispatchWsEvent(["id": id, "type": "error", "message": "INVALID_WS_URL"])
            return
        }

        let task = wsSession.webSocketTask(with: url)
        wsLock.lock()
        wsTasksById[id] = task
        wsIdByTaskId[task.taskIdentifier] = id
        wsLock.unlock()

        task.resume()
        receiveNextMessage(id: id, task: task)
    }

    private func sendWebSocketText(id: String, text: String) {
        wsLock.lock()
        let task = wsTasksById[id]
        wsLock.unlock()
        task?.send(.string(text)) { [weak self] error in
            if let error = error {
                self?.dispatchWsEvent([
                    "id": id,
                    "type": "error",
                    "message": error.localizedDescription
                ])
            }
        }
    }

    private func closeWebSocket(id: String, silent: Bool = false) {
        wsLock.lock()
        let task = wsTasksById.removeValue(forKey: id)
        if let t = task {
            wsIdByTaskId.removeValue(forKey: t.taskIdentifier)
        }
        wsLock.unlock()

        task?.cancel(with: .normalClosure, reason: nil)
        if !silent, task != nil {
            dispatchWsEvent(["id": id, "type": "close", "code": 1000, "reason": "closed"])
        }
    }

    func closeAll() {
        wsLock.lock()
        let tasks = Array(wsTasksById.values)
        wsTasksById.removeAll()
        wsIdByTaskId.removeAll()
        wsLock.unlock()

        for task in tasks {
            task.cancel(with: .goingAway, reason: nil)
        }
    }

    private func receiveNextMessage(id: String, task: URLSessionWebSocketTask) {
        task.receive { [weak self] result in
            guard let self = self else { return }
            switch result {
            case .success(let message):
                switch message {
                case .string(let text):
                    self.dispatchWsEvent(["id": id, "type": "message", "data": text])
                case .data(let data):
                    if let text = String(data: data, encoding: .utf8) {
                        self.dispatchWsEvent(["id": id, "type": "message", "data": text])
                    }
                @unknown default:
                    break
                }
                self.receiveNextMessage(id: id, task: task)

            case .failure(let error):
                self.wsLock.lock()
                let stillTracked = (self.wsTasksById[id] === task)
                if stillTracked {
                    self.wsTasksById.removeValue(forKey: id)
                    self.wsIdByTaskId.removeValue(forKey: task.taskIdentifier)
                }
                self.wsLock.unlock()

                if stillTracked {
                    self.dispatchWsEvent([
                        "id": id,
                        "type": "error",
                        "message": error.localizedDescription
                    ])
                    self.dispatchWsEvent([
                        "id": id,
                        "type": "close",
                        "code": 1006,
                        "reason": error.localizedDescription
                    ])
                }
            }
        }
    }

    func urlSession(
        _ session: URLSession,
        webSocketTask: URLSessionWebSocketTask,
        didOpenWithProtocol protocol: String?
    ) {
        wsLock.lock()
        let id = wsIdByTaskId[webSocketTask.taskIdentifier]
        wsLock.unlock()
        if let id = id {
            dispatchWsEvent(["id": id, "type": "open"])
        }
    }

    func urlSession(
        _ session: URLSession,
        webSocketTask: URLSessionWebSocketTask,
        didCloseWith closeCode: URLSessionWebSocketTask.CloseCode,
        reason: Data?
    ) {
        wsLock.lock()
        let id = wsIdByTaskId.removeValue(forKey: webSocketTask.taskIdentifier)
        if let id = id, wsTasksById[id] === webSocketTask {
            wsTasksById.removeValue(forKey: id)
        }
        wsLock.unlock()

        if let id = id {
            let reasonStr = reason.flatMap { String(data: $0, encoding: .utf8) } ?? ""
            dispatchWsEvent([
                "id": id,
                "type": "close",
                "code": closeCode.rawValue,
                "reason": reasonStr
            ])
        }
    }

    private func dispatchWsEvent(_ payload: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else { return }
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(
                "window.__dawnBridgeWsDispatch && window.__dawnBridgeWsDispatch(\(json));",
                completionHandler: nil
            )
        }
    }
}
