import MPicCore
import SwiftUI

struct PhotoLayout {
    let area: CGSize
    let pixels: CGSize
    let displayScale: CGFloat

    var fit: CGFloat { min(area.width / pixels.width, area.height / pixels.height) }

    static func previewLimit(for area: CGSize, displayScale: CGFloat) -> Int {
        let longest = max(area.width, area.height) * displayScale
        return min(4096, max(512, Int(ceil(longest / 256)) * 256))
    }

    func frame(zoom: CGFloat, actualSize: Bool, offset: CGSize) -> CGRect {
        let scale = actualSize ? 1 / displayScale : fit * zoom
        let size = CGSize(width: pixels.width * scale, height: pixels.height * scale)
        func origin(_ space: CGFloat, _ shift: CGFloat) -> CGFloat {
            let position = space >= 0 ? space / 2 : min(0, max(space, space / 2 + shift))
            return actualSize ? (position * displayScale).rounded() / displayScale : position
        }
        return CGRect(x: origin(area.width - size.width, offset.width),
                      y: origin(area.height - size.height, offset.height), width: size.width, height: size.height)
    }

    func anchored(at point: CGPoint, from previous: CGRect, zoom: CGFloat, actualSize: Bool) -> CGSize {
        guard previous.width > 0 else { return .zero }
        let next = frame(zoom: zoom, actualSize: actualSize, offset: .zero)
        let ratio = next.width / previous.width
        return CGSize(width: point.x - area.width / 2 + (previous.midX - point.x) * ratio,
                      height: point.y - area.height / 2 + (previous.midY - point.y) * ratio)
    }
}

struct PhotoCanvas: View {
    let model: LibraryModel
    let file: MediaFile
    @Binding var nativeFile: URL?
    @Environment(\.displayScale) private var displayScale
    @State private var preview: PhotoPreview?
    @State private var detail: CGImage?
    @State private var failed = false
    @State private var detailFailed = false
    @State private var offset = CGSize.zero
    @State private var pointer: CGPoint?
    @State private var holding = false

    var body: some View {
        GeometryReader { geometry in
            let limit = PhotoLayout.previewLimit(for: geometry.size, displayScale: displayScale)
            ZStack {
                if let preview {
                    photo(preview, area: geometry.size)
                } else if failed {
                    MediaFailure(file: file)
                } else {
                    ProgressView()
                }
            }
            .frame(width: geometry.size.width, height: geometry.size.height)
            .clipped()
            .task(id: model.previews.constrained ? min(limit, 1536) : limit) {
                let cache = model.previews
                if let hit = cache.cached(file.url, limit: limit) {
                    preview = hit
                    return
                }
                try? await Task.sleep(for: .milliseconds(preview == nil ? 25 : 140))
                guard !Task.isCancelled else { return }
                let result = await cache.preview(file.url, limit: limit)
                guard !Task.isCancelled else { return }
                if let result { preview = result }
                failed = preview == nil
            }
            .prefetchNeighbors(model, limit: limit, ready: preview != nil && !holding && !model.peeking
                && !model.actualSize && model.zoom == 1)
        }
    }

    private func photo(_ preview: PhotoPreview, area: CGSize) -> some View {
        let layout = PhotoLayout(area: area, pixels: preview.pixels, displayScale: displayScale)
        let available = preview.isOriginal || (!detailFailed && !model.previews.constrained
            && PhotoPreview.canDecodeOriginal(preview.pixels))
        let checking = (holding || model.peeking) && available && !model.actualSize
        let native = (checking || model.actualSize) && available
        let requested = !preview.isOriginal && available && (native || model.zoom > 1)
        let current = layout.frame(zoom: model.zoom, actualSize: model.actualSize && available, offset: offset)
        let frame = checking ? layout.frame(zoom: 1, actualSize: true, offset: layout.anchored(
            at: pointer ?? CGPoint(x: area.width / 2, y: area.height / 2), from: current, zoom: 1, actualSize: true)) : current
        return Image(detail ?? preview.image, scale: 1, label: Text(file.name))
            .resizable().interpolation(native && (preview.isOriginal || detail != nil) ? .none : .high)
            .frame(width: frame.width, height: frame.height)
            .position(x: frame.midX, y: frame.midY)
            .frame(width: area.width, height: area.height)
            .overlay {
                CanvasInput(model: model, holding: $holding, pointer: $pointer, toggle: { point in
                    if model.actualSize { model.fit() }
                    else if available {
                        offset = layout.anchored(at: point, from: current, zoom: 1, actualSize: true)
                        model.actualSize = true
                    }
                }, pan: { delta in
                    guard !checking else { return }
                    let previous = layout.frame(zoom: model.zoom, actualSize: model.actualSize, offset: offset)
                    offset = CGSize(width: previous.midX - area.width / 2 + delta.width,
                                    height: previous.midY - area.height / 2 + delta.height)
                }, scale: { factor, point in
                    guard !checking, layout.fit > 0 else { return }
                    let previous = layout.frame(zoom: model.zoom, actualSize: model.actualSize, offset: offset)
                    model.scale(by: factor)
                    offset = layout.anchored(at: point, from: previous, zoom: model.zoom, actualSize: false)
                })
            }
            .overlay(alignment: .bottom) {
                if !available || (native && requested && detail == nil) {
                    Text(available ? "预览 · 正在读取原图…" : "预览 · 原像素不可用")
                        .padding(8).background(Palette.panel, in: Capsule()).padding(12).allowsHitTesting(false)
                }
            }
            .onChange(of: available, initial: true) { nativeFile = available ? file.url : nil }
            .onChange(of: model.actualSize && available ? layout.fit * displayScale : 0, initial: true) { _, scale in
                if scale > 0 { model.zoom = 1 / scale }
            }
            .onChange(of: model.actualSize && !available, initial: true) {
                if model.actualSize && !available { model.fit() }
            }
            .onChange(of: !model.actualSize && model.zoom == 1) {
                if !model.actualSize && model.zoom == 1 { offset = .zero }
            }
            .task(id: requested) {
                guard requested else { detail = nil; return }
                let result = await model.previews.original(file.url, pixels: preview.pixels)
                guard !Task.isCancelled else { return }
                detail = result
                detailFailed = result == nil && !model.previews.constrained
            }
    }
}

private struct CanvasInput: NSViewRepresentable {
    let model: LibraryModel
    @Binding var holding: Bool
    @Binding var pointer: CGPoint?
    let toggle: (CGPoint) -> Void
    let pan: (CGSize) -> Void
    let scale: (CGFloat, CGPoint) -> Void

    func makeNSView(context: Context) -> Surface {
        let surface = Surface()
        surface.addTrackingArea(NSTrackingArea(rect: .zero, options: [.inVisibleRect, .activeInKeyWindow,
            .mouseMoved, .mouseEnteredAndExited], owner: surface))
        return surface
    }

    func updateNSView(_ surface: Surface, context: Context) {
        surface.input = self
    }

    final class Surface: NSView {
        var input: CanvasInput?
        private var hold: Task<Void, Never>?
        private var lastPoint = CGPoint.zero
        private var swipeDistance: CGFloat?

        override var isFlipped: Bool { true }

        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            NotificationCenter.default.removeObserver(self)
            guard let window else { hold?.cancel(); return }
            NotificationCenter.default.addObserver(self, selector: #selector(releaseHold),
                name: NSWindow.didResignKeyNotification, object: window)
        }

        @objc private func releaseHold() {
            hold?.cancel()
            hold = nil
            input?.holding = false
        }

        override func mouseEntered(with event: NSEvent) { mouseMoved(with: event) }
        override func mouseExited(with event: NSEvent) { input?.pointer = nil }
        override func mouseMoved(with event: NSEvent) { input?.pointer = convert(event.locationInWindow, from: nil) }

        override func mouseDown(with event: NSEvent) {
            releaseHold()
            lastPoint = convert(event.locationInWindow, from: nil)
            input?.pointer = lastPoint
            if event.clickCount == 2 {
                input?.toggle(lastPoint)
                return
            }
            hold = Task { [weak self] in
                try? await Task.sleep(for: .milliseconds(250))
                guard !Task.isCancelled, self?.window?.isKeyWindow == true else { return }
                self?.input?.holding = true
            }
        }

        override func mouseDragged(with event: NSEvent) {
            let point = convert(event.locationInWindow, from: nil)
            let delta = CGSize(width: point.x - lastPoint.x, height: point.y - lastPoint.y)
            if hold != nil && hypot(delta.width, delta.height) < 4 { return }
            hold?.cancel()
            hold = nil
            lastPoint = point
            input?.pointer = point
            if input?.holding == false { input?.pan(delta) }
        }

        override func mouseUp(with event: NSEvent) { releaseHold() }

        override func magnify(with event: NSEvent) {
            input?.scale(1 + event.magnification, convert(event.locationInWindow, from: nil))
        }

        override func scrollWheel(with event: NSEvent) {
            guard let input else { return }
            let horizontal = event.scrollingDeltaX
            let vertical = event.scrollingDeltaY
            let model = input.model
            if event.phase.isEmpty && event.momentumPhase.isEmpty {
                guard vertical != 0 else { return }
                if model.wheelNavigates { model.move(vertical > 0 ? -1 : 1) }
                else {
                    input.scale(pow(1.15, max(-3, min(3, vertical))), convert(event.locationInWindow, from: nil))
                }
            } else if model.actualSize || model.zoom > 1 {
                swipeDistance = nil
                input.pan(CGSize(width: horizontal, height: vertical))
            } else if event.momentumPhase.isEmpty {
                if event.phase.contains(.began) { swipeDistance = 0 }
                guard let distance = swipeDistance, abs(horizontal) > abs(vertical) else { return }
                let total = distance + horizontal
                if abs(total) >= 44 {
                    swipeDistance = nil
                    model.move(total < 0 ? 1 : -1)
                } else {
                    swipeDistance = total
                }
            }
        }
    }
}
