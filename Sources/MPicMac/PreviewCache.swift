import CoreGraphics
import Foundation
import Observation

final class PhotoPreview: Sendable {
    let image: CGImage
    let pixels: CGSize
    let limit: Int

    init(image: CGImage, pixels: CGSize, limit: Int) {
        self.image = image
        self.pixels = pixels
        self.limit = limit
    }

    var isOriginal: Bool { CGSize(width: image.width, height: image.height) == pixels }

    static func canDecodeOriginal(_ pixels: CGSize) -> Bool {
        pixels.width * pixels.height * 8 <= 320 * 1024 * 1024
    }
}

@MainActor @Observable
final class PreviewCache {
    @ObservationIgnored private var images: [(url: URL, preview: PhotoPreview)] = []
    private let foreground = MediaReader()
    private let background = MediaReader()
    private let pressure = DispatchSource.makeMemoryPressureSource(eventMask: [.warning, .critical, .normal], queue: .main)
    private(set) var constrained = false

    init() {
        pressure.setEventHandler { [weak self] in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.setPressure(!self.pressure.data.contains(.normal))
            }
        }
        pressure.activate()
    }

    func setPressure(_ active: Bool) {
        constrained = active
        if active { images.removeAll() }
    }

    func cached(_ url: URL, limit: Int) -> PhotoPreview? {
        guard let preview = images.first(where: { $0.url == url })?.preview,
              preview.isOriginal || preview.limit >= limit else { return nil }
        return preview
    }

    func retainNeighbors(_ urls: Set<URL>) {
        images.removeAll { !urls.contains($0.url) }
    }

    func preview(_ url: URL, limit: Int, prefetch: Bool = false) async -> PhotoPreview? {
        guard !Task.isCancelled, !prefetch || !constrained else { return nil }
        if let hit = cached(url, limit: limit) { return hit }
        let reader = prefetch ? background : foreground
        let decoded = await reader.preview(url, limit: constrained ? min(limit, 1536) : limit, prefetch: prefetch)
        guard !Task.isCancelled, !prefetch || !constrained else { return nil }
        guard let decoded else { return nil }
        if !constrained, cached(url, limit: decoded.limit) == nil {
            images.removeAll { $0.url == url }
            images.append((url, decoded))
            while images.count > 3 || images.reduce(0, { $0 + $1.preview.image.bytesPerRow * $1.preview.image.height }) > 96 * 1024 * 1024 {
                images.removeFirst()
            }
        }
        return decoded
    }

    func original(_ url: URL, pixels: CGSize) async -> CGImage? {
        guard !constrained else { return nil }
        let image = await foreground.original(url, pixels: pixels)
        return constrained || Task.isCancelled ? nil : image
    }
}
