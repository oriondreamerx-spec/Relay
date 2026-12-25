import Cocoa

guard CommandLine.arguments.count >= 2 else {
    fputs("Usage: swift generate_icon.swift <output.iconset>\n", stderr)
    exit(1)
}

let iconsetPath = CommandLine.arguments[1]
let fm = FileManager.default
try? fm.removeItem(atPath: iconsetPath)
try fm.createDirectory(atPath: iconsetPath, withIntermediateDirectories: true)

let specs: [(String, Int)] = [
    ("icon_16x16.png", 16),
    ("icon_16x16@2x.png", 32),
    ("icon_32x32.png", 32),
    ("icon_32x32@2x.png", 64),
    ("icon_128x128.png", 128),
    ("icon_128x128@2x.png", 256),
    ("icon_256x256.png", 256),
    ("icon_256x256@2x.png", 512),
    ("icon_512x512.png", 512),
    ("icon_512x512@2x.png", 1024),
]

func renderIcon(pixelSize: Int) -> Data? {
    let s = CGFloat(pixelSize)
    guard let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: pixelSize,
        pixelsHigh: pixelSize,
        bitsPerSample: 8,
        samplesPerPixel: 4,
        hasAlpha: true,
        isPlanar: false,
        colorSpaceName: .deviceRGB,
        bytesPerRow: 0,
        bitsPerPixel: 0
    ) else { return nil }

    rep.size = NSSize(width: s, height: s)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    defer { NSGraphicsContext.restoreGraphicsState() }

    guard let ctx = NSGraphicsContext.current?.cgContext else { return nil }
    ctx.setAllowsAntialiasing(true)
    ctx.setShouldAntialias(true)

    // macOS app icon standard inset (~10% padding around rounded tile)
    let inset = s * 0.098
    let tileRect = NSRect(x: inset, y: inset, width: s - inset * 2, height: s - inset * 2)
    let tileRadius = tileRect.width * 0.225

    // Subtle elevation shadow for Dock clarity
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -s * 0.014), blur: s * 0.028, color: NSColor(white: 0, alpha: 0.35).cgColor)
    let bgPath = NSBezierPath(roundedRect: tileRect, xRadius: tileRadius, yRadius: tileRadius)
    NSColor(srgbRed: 0x11 / 255.0, green: 0x12 / 255.0, blue: 0x14 / 255.0, alpha: 1.0).setFill()
    bgPath.fill()
    ctx.restoreGState()

    // Crisp 1px-equivalent outer border for dark-mode Dock separation
    let borderPath = NSBezierPath(roundedRect: tileRect.insetBy(dx: max(0.5, s * 0.004), dy: max(0.5, s * 0.004)), xRadius: tileRadius, yRadius: tileRadius)
    borderPath.lineWidth = max(1.0, s * 0.008)
    NSColor(srgbRed: 0x2c / 255.0, green: 0x30 / 255.0, blue: 0x38 / 255.0, alpha: 1.0).setStroke()
    borderPath.stroke()

    // Relay geometric workbench grid mark (matching public/icon-512.svg)
    let scale = tileRect.width / 512.0
    let ox = tileRect.minX
    let oy = tileRect.minY

    let strokeWidth = max(1.2, 28.0 * scale)
    let glyphColor = NSColor(srgbRed: 0xec / 255.0, green: 0xee / 255.0, blue: 0xf2 / 255.0, alpha: 1.0)
    glyphColor.setStroke()

    // Outer frame: (116, 116, 280, 280), rx=48
    let frameRect = NSRect(
        x: ox + 116.0 * scale,
        y: oy + (512.0 - 116.0 - 280.0) * scale,
        width: 280.0 * scale,
        height: 280.0 * scale
    )
    let framePath = NSBezierPath(roundedRect: frameRect, xRadius: 48.0 * scale, yRadius: 48.0 * scale)
    framePath.lineWidth = strokeWidth
    framePath.stroke()

    // Horizontal line: y = 224 from top -> 512 - 224 = 288 from bottom
    let hLine = NSBezierPath()
    hLine.move(to: NSPoint(x: ox + 116.0 * scale, y: oy + (512.0 - 224.0) * scale))
    hLine.line(to: NSPoint(x: ox + 396.0 * scale, y: oy + (512.0 - 224.0) * scale))
    hLine.lineWidth = strokeWidth
    hLine.stroke()

    // Vertical line: x = 224, from y=224 down to y=396 (from bottom: 288 down to 116)
    let vLine = NSBezierPath()
    vLine.move(to: NSPoint(x: ox + 224.0 * scale, y: oy + (512.0 - 224.0) * scale))
    vLine.line(to: NSPoint(x: ox + 224.0 * scale, y: oy + (512.0 - 396.0) * scale))
    vLine.lineWidth = strokeWidth
    vLine.stroke()

    return rep.representation(using: .png, properties: [:])
}

for (filename, px) in specs {
    guard let data = renderIcon(pixelSize: px) else {
        fputs("Failed to render \(filename)\n", stderr)
        exit(1)
    }
    let outURL = URL(fileURLWithPath: iconsetPath).appendingPathComponent(filename)
    try data.write(to: outURL)
}
