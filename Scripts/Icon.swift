import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

func drawIcon(pixels: Int, at url: URL) throws {
    let space = CGColorSpaceCreateDeviceRGB()
    let context = CGContext(data: nil, width: pixels, height: pixels, bitsPerComponent: 8, bytesPerRow: 0,
        space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    let scale = CGFloat(pixels) / 1024
    context.scaleBy(x: scale, y: scale)
    let tile = CGPath(roundedRect: CGRect(x: 100, y: 100, width: 824, height: 824),
        cornerWidth: 182, cornerHeight: 182, transform: nil)
    context.saveGState()
    context.setShadow(offset: CGSize(width: 0, height: -15), blur: 26, color: CGColor(gray: 0, alpha: 0.32))
    context.addPath(tile)
    context.fillPath()
    context.restoreGState()
    context.addPath(tile)
    context.clip()
    let night = CGColor(red: 0.055, green: 0.11, blue: 0.18, alpha: 1)
    let sky = CGColor(red: 0.12, green: 0.38, blue: 0.43, alpha: 1)
    let mint = CGColor(red: 0.53, green: 0.94, blue: 0.81, alpha: 1)
    let snow = CGColor(red: 0.92, green: 1, blue: 0.97, alpha: 1)
    let gradient = CGGradient(colorsSpace: space, colors: [sky, night] as CFArray, locations: nil)!
    context.drawLinearGradient(gradient, start: CGPoint(x: 300, y: 924), end: CGPoint(x: 700, y: 100), options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
    context.translateBy(x: 512, y: 512)
    let photo = CGPath(roundedRect: CGRect(x: -278, y: -221, width: 556, height: 442), cornerWidth: 56, cornerHeight: 56, transform: nil)
    context.saveGState()
    context.rotate(by: 0.21)
    context.setFillColor(mint)
    context.addPath(photo)
    context.fillPath()
    context.restoreGState()
    context.rotate(by: -0.08)
    context.translateBy(x: 22, y: -18)
    context.saveGState()
    context.setShadow(offset: CGSize(width: -8, height: 8), blur: 32, color: CGColor(gray: 0, alpha: 0.3))
    context.setFillColor(snow)
    context.addPath(photo)
    context.fillPath()
    context.restoreGState()
    context.addPath(CGPath(roundedRect: CGRect(x: -235, y: -178, width: 470, height: 356), cornerWidth: 23, cornerHeight: 23, transform: nil))
    context.clip()
    context.setFillColor(sky)
    context.fill(CGRect(x: -235, y: -178, width: 470, height: 356))
    context.setFillColor(CGColor(red: 1, green: 0.79, blue: 0.48, alpha: 1))
    context.fillEllipse(in: CGRect(x: 52, y: 30, width: 106, height: 106))
    context.setFillColor(mint)
    context.addLines(between: [CGPoint(x: -270, y: -110), CGPoint(x: -92, y: 77), CGPoint(x: 143, y: -184), CGPoint(x: -270, y: -184)])
    context.fillPath()
    context.setFillColor(night)
    context.addLines(between: [CGPoint(x: -180, y: -200), CGPoint(x: 140, y: -4), CGPoint(x: 266, y: -99), CGPoint(x: 266, y: -200)])
    context.fillPath()
    let destination = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(destination, context.makeImage()!, nil)
    guard CGImageDestinationFinalize(destination) else { throw CocoaError(.fileWriteUnknown) }
}

let directory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
for size in [16, 32, 128, 256, 512] {
    for multiplier in [1, 2] {
        let name = "icon_\(size)x\(size)\(multiplier == 2 ? "@2x" : "").png"
        try drawIcon(pixels: size * multiplier, at: directory.appendingPathComponent(name))
    }
}
