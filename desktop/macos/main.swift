import Cocoa

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = RelayAppDelegate()
app.delegate = delegate
app.run()
