import Cocoa

guard CommandLine.arguments.count >= 3 else {
    fputs("Usage: swift generate_icon.swift <output.iconset> <source_logo.png>\n", stderr)
    exit(1)
}

let iconsetPath = CommandLine.arguments[1]
let sourceLogoPath = CommandLine.arguments[2]

guard let sourceImage = NSImage(contentsOfFile: sourceLogoPath) else {
    fputs("Failed to load source logo image at: \(sourceLogoPath)\n", stderr)
    exit(1)
}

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
    ctx.interpolationQuality = .high

    // macOS app icon standard inset (~9.8% padding around squircle tile)
    let inset = s * 0.098
    let tileRect = NSRect(x: inset, y: inset, width: s - inset * 2, height: s - inset * 2)
    let tileRadius = tileRect.width * 0.225

    // Subtle elevation shadow for Dock clarity
    ctx.saveGState()
    ctx.setShadow(
        offset: CGSize(width: 0, height: -s * 0.014),
        blur: s * 0.028,
        color: NSColor(srgbRed: 0.12, green: 0.10, blue: 0.08, alpha: 0.26).cgColor
    )
    let bgPath = NSBezierPath(roundedRect: tileRect, xRadius: tileRadius, yRadius: tileRadius)
    // Warm Ivory (#FAF6F0) canvas matching Dawn Brand Sheet
    NSColor(srgbRed: 0xfa / 255.0, green: 0xf6 / 255.0, blue: 0xf0 / 255.0, alpha: 1.0).setFill()
    bgPath.fill()
    ctx.restoreGState()

    // Crisp warm hairline border for light/dark Dock separation
    let borderPath = NSBezierPath(
        roundedRect: tileRect.insetBy(dx: max(0.5, s * 0.003), dy: max(0.5, s * 0.003)),
        xRadius: tileRadius,
        yRadius: tileRadius
    )
    borderPath.lineWidth = max(0.8, s * 0.006)
    NSColor(srgbRed: 0x1f / 255.0, green: 0x1c / 255.0, blue: 0x18 / 255.0, alpha: 0.09).setStroke()
    borderPath.stroke()

    // Clip to squircle and draw luminous Dawn logo centered
    ctx.saveGState()
    bgPath.addClip()
    let logoSize = tileRect.width * 0.72
    let logoRect = NSRect(
        x: tileRect.midX - logoSize / 2.0,
        y: tileRect.midY - logoSize / 2.0,
        width: logoSize,
        height: logoSize
    )
    sourceImage.draw(
        in: logoRect,
        from: NSRect(origin: .zero, size: sourceImage.size),
        operation: .sourceOver,
        fraction: 1.0
    )
    ctx.restoreGState()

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
