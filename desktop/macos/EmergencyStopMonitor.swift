import Cocoa
import ApplicationServices

/// Global 50ms physical Emergency Stop monitor using CGEventTap.
/// Completely inactive when disarmed; only listens when an L2/L3 skill run calls arm(mode:).
final class EmergencyStopMonitor {
    /// Magic user-data tag stamped on all synthetic Dawn CGEvents ("DAWN") to distinguish from physical human input.
    static let syntheticEventMagic: Int64 = 0x4441574E

    enum Mode: String {
        case l2
        case l3
    }

    private let lock = NSLock()
    private var _armed = false
    private var _frozen = false
    private var _mode: Mode = .l3
    private var lastMousePoint: CGPoint?

    private var eventTap: CFMachPort?
    private var runLoopSource: CFRunLoopSource?

    private let enginePort: Int
    private let bridgeToken: String
    var onEmergencyStopUI: ((String) -> Void)?

    init(enginePort: Int, bridgeToken: String) {
        self.enginePort = enginePort
        self.bridgeToken = bridgeToken
    }

    deinit {
        stopTap()
    }

    var isArmed: Bool {
        lock.lock()
        defer { lock.unlock() }
        return _armed
    }

    var isFrozen: Bool {
        lock.lock()
        defer { lock.unlock() }
        return _frozen
    }

    func arm(mode: Mode) {
        lock.lock()
        _armed = true
        _frozen = false
        _mode = mode
        lastMousePoint = nil
        lock.unlock()

        DispatchQueue.main.async { [weak self] in
            self?.startTapIfTrusted()
        }
    }

    func disarm() {
        lock.lock()
        _armed = false
        _frozen = false
        lastMousePoint = nil
        lock.unlock()

        DispatchQueue.main.async { [weak self] in
            self?.stopTap()
        }
    }

    func resetFreeze() {
        lock.lock()
        _frozen = false
        lastMousePoint = nil
        lock.unlock()
    }

    func triggerFreeze(reason: String, notifyEngine: Bool = true) {
        lock.lock()
        let alreadyFrozen = _frozen
        _frozen = true
        lock.unlock()

        if alreadyFrozen {
            return
        }

        if notifyEngine {
            notifyPythonEmergencyStop(reason: reason)
        }

        DispatchQueue.main.async { [weak self] in
            self?.onEmergencyStopUI?(reason)
        }
    }

    private func startTapIfTrusted() {
        stopTap()
        // Graceful degradation: never crash if Accessibility permission is not yet granted.
        guard AXIsProcessTrusted() else { return }

        let mask: CGEventMask = (1 << CGEventType.keyDown.rawValue)
            | (1 << CGEventType.mouseMoved.rawValue)
            | (1 << CGEventType.leftMouseDragged.rawValue)

        let refcon = Unmanaged.passUnretained(self).toOpaque()
        guard let tap = CGEvent.tapCreate(
            tap: .cgSessionEventTap,
            place: .headInsertEventTap,
            options: .listenOnly,
            eventsOfInterest: mask,
            callback: { _, type, event, userInfo in
                guard let userInfo = userInfo else {
                    return Unmanaged.passUnretained(event)
                }
                let monitor = Unmanaged<EmergencyStopMonitor>.fromOpaque(userInfo).takeUnretainedValue()
                monitor.handleTapEvent(type: type, event: event)
                return Unmanaged.passUnretained(event)
            },
            userInfo: refcon
        ) else {
            return
        }

        let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
        CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
        CGEvent.tapEnable(tap: tap, enable: true)
        self.eventTap = tap
        self.runLoopSource = source
    }

    private func stopTap() {
        if let tap = eventTap {
            CGEvent.tapEnable(tap: tap, enable: false)
            if let source = runLoopSource {
                CFRunLoopRemoveSource(CFRunLoopGetMain(), source, .commonModes)
            }
            CFMachPortInvalidate(tap)
        }
        eventTap = nil
        runLoopSource = nil
    }

    private func handleTapEvent(type: CGEventType, event: CGEvent) {
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            if let tap = eventTap {
                CGEvent.tapEnable(tap: tap, enable: true)
            }
            return
        }

        // Ignore synthetic events injected by Dawn itself
        if event.getIntegerValueField(.eventSourceUserData) == Self.syntheticEventMagic {
            return
        }

        lock.lock()
        let armed = _armed
        let frozen = _frozen
        let mode = _mode
        lock.unlock()

        guard armed && !frozen else { return }

        if type == .keyDown {
            let keyCode = event.getIntegerValueField(.keyboardEventKeycode)
            if keyCode == 53 { // Esc
                triggerFreeze(reason: "检测到物理按键 Esc，已触发 50ms 急停并锁定全部写操作")
            }
            return
        }

        if mode == .l3 && (type == .mouseMoved || type == .leftMouseDragged) {
            let loc = event.location
            lock.lock()
            defer { lock.unlock() }
            if let prev = lastMousePoint {
                let dist = hypot(loc.x - prev.x, loc.y - prev.y)
                if dist > 45.0 {
                    lastMousePoint = nil
                    lock.unlock()
                    triggerFreeze(reason: "检测到人类物理移动鼠标接管，已触发 50ms 急停并锁定写操作")
                    lock.lock()
                }
            } else {
                lastMousePoint = loc
            }
        }
    }

    private func notifyPythonEmergencyStop(reason: String) {
        guard let url = URL(string: "http://127.0.0.1:\(enginePort)/api/runs/emergency-stop") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 2.0
        req.setValue("Bearer \(bridgeToken)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["reason": reason])

        let config = URLSessionConfiguration.ephemeral
        config.connectionProxyDictionary = [:] // Never proxy loopback!
        let session = URLSession(configuration: config)
        session.dataTask(with: req) { _, _, _ in
            session.finishTasksAndInvalidate()
        }.resume()
    }
}
