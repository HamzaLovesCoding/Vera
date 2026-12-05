// Draws Vera's app icons and splash image from the logo geometry (the same
// numbers as src/ui/Logo.tsx), so they never drift from the in-app mark.
// Run from mobile/:  swift scripts/make-icons.swift
// Then `npx expo prebuild` (or the next `expo run:ios`) picks them up.
import AppKit

func rgb(_ hex: UInt32, _ a: CGFloat = 1) -> CGColor {
  CGColor(srgbRed: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: a)
}

let night = rgb(0x1B2435), nightRaised = rgb(0x27324A)
let sage = rgb(0xB3D1C6), lavender = rgb(0xC9C1E8), overlap = rgb(0x7A8FB2), white = rgb(0xFFFFFF)

struct Style {
  var ring: CGColor?, disk: CGColor?, orbit: CGColor?, dot: CGColor?
  static let light = Style(ring: rgb(0xD6E0DC), disk: rgb(0xFAFCFB), orbit: lavender, dot: overlap)
  static let dark = Style(ring: rgb(0xCCDBD6, 0.28), disk: nightRaised, orbit: rgb(0xC9C1E8, 0.55), dot: lavender)
  static let bare = Style(ring: nil, disk: nil, orbit: nil, dot: nil)
}

/// Draws the mark on its 200-unit grid, scaled so the grid spans `span` px, centred in a `size` canvas.
func mark(_ ctx: CGContext, size: CGFloat, span: CGFloat, style: Style, mono: Bool = false) {
  ctx.saveGState()
  let k = span / 200
  ctx.translateBy(x: (size - span) / 2, y: (size - span) / 2)
  ctx.scaleBy(x: k, y: k)
  func disc(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat, _ c: CGColor) {
    ctx.setFillColor(c); ctx.fillEllipse(in: CGRect(x: x - r, y: y - r, width: 2 * r, height: 2 * r))
  }
  if let ring = style.ring {
    ctx.setStrokeColor(ring); ctx.setLineWidth(2.4)
    ctx.strokeEllipse(in: CGRect(x: 3, y: 3, width: 194, height: 194))
  }
  if let disk = style.disk { disc(100, 100, 71.5, disk) }
  if let orbit = style.orbit {
    ctx.setStrokeColor(orbit); ctx.setLineWidth(2.2); ctx.setLineCap(.round)
    ctx.setLineDash(phase: 0, lengths: [0.1, 6.2])
    ctx.strokeEllipse(in: CGRect(x: 16.5, y: 16.5, width: 167, height: 167))
    ctx.setLineDash(phase: 0, lengths: [])
  }
  if let dot = style.dot {
    // CoreGraphics' y axis points up, so 12 o'clock is +90 degrees.
    for deg in [90.0, -30.0, 210.0] {
      let a = deg * .pi / 180
      disc(100 + 83.5 * CGFloat(cos(a)), 100 + 83.5 * CGFloat(sin(a)), 5.2, dot)
    }
  }
  let dx: CGFloat = 20.75, r: CGFloat = 42.5
  disc(100 - dx, 100, r, mono ? white : sage)
  disc(100 + dx, 100, r, mono ? white : lavender)
  if !mono {
    ctx.saveGState()
    ctx.addEllipse(in: CGRect(x: 100 + dx - r, y: 100 - r, width: 2 * r, height: 2 * r)); ctx.clip()
    disc(100 - dx, 100, r, overlap)
    ctx.restoreGState()
    disc(100, 100, 5.5, white)
  } else {
    ctx.setBlendMode(.clear); disc(100, 100, 5.5, white); ctx.setBlendMode(.normal)
  }
  ctx.restoreGState()
}

func png(_ name: String, _ size: Int, _ draw: (CGContext, CGFloat) -> Void) {
  let ctx = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
                      space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
  draw(ctx, CGFloat(size))
  let rep = NSBitmapImageRep(cgImage: ctx.makeImage()!)
  try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: "assets/\(name)"))
  print("assets/\(name)")
}

// iOS icon: no transparency allowed, so the night background is painted in.
png("icon.png", 1024) { ctx, s in
  ctx.setFillColor(night); ctx.fill(CGRect(x: 0, y: 0, width: s, height: s))
  mark(ctx, size: s, span: s * 0.8, style: .dark)
}
// Android adaptive icon: the launcher crops to the middle ~66%, so the mark stays inside it.
png("android-icon-background.png", 512) { ctx, s in
  ctx.setFillColor(night); ctx.fill(CGRect(x: 0, y: 0, width: s, height: s))
}
png("android-icon-foreground.png", 512) { ctx, s in mark(ctx, size: s, span: s * 0.6, style: .dark) }
png("android-icon-monochrome.png", 432) { ctx, s in mark(ctx, size: s, span: s * 0.9, style: .bare, mono: true) }
png("splash-icon.png", 1024) { ctx, s in mark(ctx, size: s, span: s * 0.7, style: .light) }
png("favicon.png", 48) { ctx, s in mark(ctx, size: s, span: s * 1.5, style: .bare) }
