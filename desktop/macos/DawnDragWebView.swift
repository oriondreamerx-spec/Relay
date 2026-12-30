import Cocoa
import WebKit

/// WKWebView subclass that intercepts Finder file drag-and-drop and passes real local POSIX paths to the page.
final class DawnDragWebView: WKWebView {
    override init(frame: CGRect, configuration: WKWebViewConfiguration) {
        super.init(frame: frame, configuration: configuration)
        registerForDraggedTypes([.fileURL])
    }

    required init?(coder: NSCoder) {
        super.init(coder: coder)
        registerForDraggedTypes([.fileURL])
    }

    private func extractFileURLs(from sender: NSDraggingInfo) -> [URL] {
        let pb = sender.draggingPasteboard
        guard let items = pb.readObjects(
            forClasses: [NSURL.self],
            options: [.urlReadingFileURLsOnly: true]
        ) as? [URL] else {
            return []
        }
        return items.filter { $0.isFileURL }
    }

    private func dispatchCustomEvent(name: String, detail: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: detail),
              let json = String(data: data, encoding: .utf8) else { return }
        let js = "window.dispatchEvent(new CustomEvent('\(name)', { detail: \(json) }));"
        DispatchQueue.main.async { [weak self] in
            self?.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        let urls = extractFileURLs(from: sender)
        guard !urls.isEmpty else {
            return super.draggingEntered(sender)
        }
        let exts = Array(Set(urls.map { ".\($0.pathExtension.lowercased())" }.filter { $0 != "." })).sorted()
        dispatchCustomEvent(name: "dawn:file-drag-enter", detail: [
            "count": urls.count,
            "extensions": exts,
        ])
        return .copy
    }

    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation {
        let urls = extractFileURLs(from: sender)
        if !urls.isEmpty {
            return .copy
        }
        return super.draggingUpdated(sender)
    }

    override func draggingExited(_ sender: NSDraggingInfo?) {
        dispatchCustomEvent(name: "dawn:file-drag-leave", detail: [:])
        super.draggingExited(sender)
    }

    override func draggingEnded(_ sender: NSDraggingInfo) {
        dispatchCustomEvent(name: "dawn:file-drag-leave", detail: [:])
        super.draggingEnded(sender)
    }

    override func prepareForDragOperation(_ sender: NSDraggingInfo) -> Bool {
        let urls = extractFileURLs(from: sender)
        if !urls.isEmpty {
            return true
        }
        return super.prepareForDragOperation(sender)
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        let urls = extractFileURLs(from: sender)
        guard !urls.isEmpty else {
            return super.performDragOperation(sender)
        }
        let paths = urls.map { $0.path }
        dispatchCustomEvent(name: "dawn:file-drag-leave", detail: [:])
        dispatchCustomEvent(name: "dawn:file-drop", detail: [
            "paths": paths,
        ])
        return true
    }
}
