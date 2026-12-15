import CoreGraphics
import Foundation
import ImageIO
import MPicCore
import Testing
import UniformTypeIdentifiers
@testable import MPicMac

struct PreviewTests {
    @MainActor @Test func consecutiveStepsRetainCurrentAndBothNeighbors() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: directory) }
        let source = try stripedImage()
        defer { try? FileManager.default.removeItem(at: source.url) }
        let urls = (0..<8).map { directory.appendingPathComponent("\($0).png") }
        for url in urls { try FileManager.default.copyItem(at: source.url, to: url) }
        let cache = PreviewCache()
        for position in 1...6 {
            let neighbors = Array(urls[(position-1)...(position+1)])
            cache.retainNeighbors(Set(neighbors))
            for url in neighbors { _ = await cache.preview(url, limit: 512) }
            let retained = urls.filter { cache.cached($0, limit: 512) != nil }
            #expect(retained == neighbors)
        }
    }

    @Test(arguments: [CGFloat(1), CGFloat(2)])
    func physicalPixelsAndPointerAnchor(displayScale: CGFloat) {
        let layout = PhotoLayout(area: CGSize(width: 801, height: 601),
                                 pixels: CGSize(width: 8192, height: 4096), displayScale: displayScale)
        let fit = layout.frame(zoom: 1, actualSize: false, offset: .zero)
        #expect(fit.width == 801)
        let pointer = CGPoint(x: 320, y: 240)
        let offset = layout.anchored(at: pointer, from: fit, zoom: 1, actualSize: true)
        let native = layout.frame(zoom: 1, actualSize: true, offset: offset)
        #expect(native.width * displayScale == 8192)
        #expect(native.height * displayScale == 4096)
        #expect(native.minX * displayScale == (native.minX * displayScale).rounded())
        let sourceColumn = (pointer.x - fit.minX) / fit.width * 8192
        #expect(abs((pointer.x - native.minX) * displayScale - sourceColumn) <= 0.5)
        #expect(layout.frame(zoom: 1, actualSize: false, offset: offset) == fit)
    }

    @Test func nativeDetailBeyondPreviewLimit() async throws {
        let file = try stripedImage()
        defer { try? FileManager.default.removeItem(at: file.url) }
        let reader = MediaReader()
        let fit = try #require(await reader.preview(file.url, limit: 1024))
        #expect(fit.image.width <= 1024)
        #expect(fit.pixels == CGSize(width: 8192, height: 32))
        #expect(!fit.isOriginal)
        let detail = try #require(await reader.original(file.url, pixels: fit.pixels))
        #expect(detail.width == 8192)
        let context = try #require(CGContext(data: nil, width: 8192, height: 32, bitsPerComponent: 8,
            bytesPerRow: 0, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: 0))
        context.draw(detail, in: CGRect(origin: .zero, size: fit.pixels))
        let bytes = try #require(context.data?.assumingMemoryBound(to: UInt8.self))
        #expect(bytes[7000] == 255 && bytes[7001] == 0)
        #expect(!PhotoPreview.canDecodeOriginal(CGSize(width: 30000, height: 20000)))
        #expect(await reader.original(file.url, pixels: CGSize(width: 8192, height: 33)) == nil)
    }

    @MainActor @Test func prefetchCancellationAndPressure() async throws {
        let file = try stripedImage()
        defer { try? FileManager.default.removeItem(at: file.url) }
        let cache = PreviewCache()
        let cancelled = Task { await cache.preview(file.url, limit: 1024, prefetch: true) }
        cancelled.cancel()
        #expect(await cancelled.value == nil)
        #expect(cache.cached(file.url, limit: 1024) == nil)
        let warmed = await cache.preview(file.url, limit: 1024, prefetch: true)
        let volume = try file.url.resourceValues(forKeys: [.volumeIsInternalKey, .volumeIsLocalKey])
        let fit = try #require(await cache.preview(file.url, limit: 1024))
        if volume.volumeIsInternal == true && volume.volumeIsLocal == true {
            #expect(warmed?.image === fit.image)
        } else {
            #expect(warmed == nil)
        }
        #expect(cache.cached(file.url, limit: 512)?.image === fit.image)
        #expect(cache.cached(file.url, limit: 2048) == nil)
        cache.setPressure(true)
        #expect(cache.cached(file.url, limit: 512) == nil)
        #expect(await cache.preview(file.url, limit: 512, prefetch: true) == nil)
        #expect(await cache.original(file.url, pixels: fit.pixels) == nil)
        #expect(await cache.preview(file.url, limit: 512) != nil)
        #expect(cache.cached(file.url, limit: 512) == nil)
        cache.setPressure(false)
        #expect(await cache.original(file.url, pixels: fit.pixels) != nil)
    }

    private func stripedImage() throws -> MediaFile {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID()).png")
        let context = try #require(CGContext(data: nil, width: 8192, height: 32, bitsPerComponent: 8,
            bytesPerRow: 0, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: 0))
        context.setFillColor(gray: 1, alpha: 1)
        for column in stride(from: 0, to: 8192, by: 2) {
            context.fill(CGRect(x: column, y: 0, width: 1, height: 32))
        }
        let image = try #require(context.makeImage())
        let destination = try #require(CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(destination, image, nil)
        try #require(CGImageDestinationFinalize(destination))
        return try #require(MediaFile(url: url))
    }
}
