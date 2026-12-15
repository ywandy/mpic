import AppKit
import AVFoundation
import MPicCore
import SwiftUI

struct GalleryGrid: View {
    let model: LibraryModel

    var body: some View {
        GeometryReader { geometry in
            let available = max(1, geometry.size.width - 40)
            let desired = Int(((available + 14) / (model.gridWidth + 14)).rounded())
            let count = max(1, min(desired, Int((available + 14) / 126)))
            let width = (available - 14 * Double(count - 1)) / Double(count)
            let files = model.selection.files
            ScrollViewReader { proxy in
                ScrollView {
                    Group {
                        if model.waterfall {
                            WaterfallColumns(model: model, files: files, count: count, available: available)
                        } else {
                            let columns = Array(repeating: GridItem(.fixed(width), spacing: 14), count: count)
                            LazyVGrid(columns: columns, spacing: 20) {
                                ForEach(files.indices, id: \.self) { index in
                                    GalleryTile(model: model, file: files[index], index: index, height: width / 1.5)
                                }
                            }
                        }
                    }
                    .padding(.horizontal, 20).padding(.vertical, 18)
                    .frame(minHeight: geometry.size.height, alignment: .top)
                    .background {
                        Color.clear.contentShape(Rectangle()).onTapGesture { model.clearSelection() }
                    }
                }
                .onChange(of: count, initial: true) { model.gridColumns = count }
                .task(id: Anchor(file: model.selection.current?.url, index: model.selection.index,
                                 size: geometry.size, columns: count, waterfall: model.waterfall,
                                 hasAspect: model.waterfall && model.selection.current.map { model.aspects[$0.url] != nil } == true)) {
                    await Task.yield()
                    guard !Task.isCancelled, model.selection.current != nil else { return }
                    proxy.scrollTo(model.selection.index)
                }
            }
        }
    }

    private struct Anchor: Equatable {
        let file: URL?
        let index: Int
        let size: CGSize
        let columns: Int
        let waterfall: Bool
        let hasAspect: Bool
    }

    nonisolated static func verticalIndex(from index: Int, down: Bool, files: [MediaFile], columns: Int,
                                          aspects: [URL: Double]) -> Int {
        guard files.indices.contains(index) else { return index }
        let layout = WaterfallLayout(files: files, columns: min(files.count, columns), aspects: aspects)
        let origin = layout.frames[index]
        var nearest = index
        var distance = Double.infinity
        for (candidate, frame) in layout.frames.enumerated() {
            let vertical = frame.midY - origin.midY
            guard down ? vertical > 0 : vertical < 0 else { continue }
            let horizontal = frame.midX - origin.midX
            let squared = vertical * vertical + horizontal * horizontal
            if squared < distance {
                nearest = candidate
                distance = squared
            }
        }
        return nearest
    }
}

private struct WaterfallLayout {
    static let width = 180.0
    static let gap = 14.0
    static let rowSpacing = 42.0
    var columns: [[Int]]
    var frames: [CGRect] = []

    init(files: [MediaFile], columns count: Int, aspects: [URL: Double]) {
        columns = Array(repeating: [], count: max(1, count))
        var bottoms = Array(repeating: 0.0, count: columns.count)
        frames.reserveCapacity(files.count)
        for (index, file) in files.enumerated() {
            let column = bottoms.indices.min { bottoms[$0] < bottoms[$1] } ?? 0
            let ratio = aspects[file.url] ?? 1.5
            let height = Self.width / (ratio.isFinite && ratio > 0 ? ratio : 1.5)
            let frame = CGRect(x: Double(column) * (Self.width + Self.gap), y: bottoms[column], width: Self.width, height: height)
            frames.append(frame)
            columns[column].append(index)
            bottoms[column] = frame.maxY + Self.rowSpacing
        }
    }
}

private struct WaterfallColumns: View {
    let model: LibraryModel
    let files: [MediaFile]
    let count: Int
    let available: Double

    var body: some View {
        let layout = WaterfallLayout(files: files, columns: count, aspects: model.aspects)
        let scale = available / (Double(count) * (WaterfallLayout.width + WaterfallLayout.gap) - WaterfallLayout.gap)
        HStack(alignment: .top, spacing: WaterfallLayout.gap * scale) {
            ForEach(layout.columns.indices, id: \.description) { column in
                LazyVStack(spacing: WaterfallLayout.rowSpacing * scale - GalleryTile.captionHeight) {
                    ForEach(layout.columns[column], id: \.self) { index in
                        GalleryTile(model: model, file: files[index], index: index, height: layout.frames[index].height * scale)
                    }
                }
                .frame(width: WaterfallLayout.width * scale)
            }
        }
    }
}

private struct GalleryTile: View {
    static let captionHeight = 22.0
    let model: LibraryModel
    let file: MediaFile
    let index: Int
    let height: Double
    @State private var hovered = false

    var body: some View {
        let selected = model.selected.contains(file.url)
        let record = model.records.record(for: file)
        VStack(spacing: 0) {
            Thumbnail(file: file, reader: model.thumbnails, selected: selected)
                .frame(height: height)
                .overlay(alignment: .bottomLeading) {
                    if file.rawURL != nil {
                        Text("RAW + JPG").font(.system(size: 10, weight: .bold))
                            .padding(.horizontal, 5).frame(height: 18)
                            .background(.black.opacity(0.72), in: RoundedRectangle(cornerRadius: 4)).padding(6)
                    } else if file.kind == .video {
                        VideoDuration(url: file.url).padding(.leading, 29).padding(.bottom, 6)
                    }
                }
                .overlay(alignment: .bottomTrailing) {
                    if record.mark != .none {
                        Image(systemName: record.mark == .favorite ? "heart.fill" : "xmark")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundStyle(record.mark == .favorite ? Color(red: 1, green: 0.65, blue: 0.73) : .white)
                            .frame(width: 26, height: 20)
                            .background(.black.opacity(0.72), in: RoundedRectangle(cornerRadius: 4)).padding(5)
                    }
                }
                .overlay {
                    if !selected && (hovered || model.selection.current?.url == file.url) {
                        RoundedRectangle(cornerRadius: 8).inset(by: -3)
                            .stroke(hovered ? Palette.muted : Palette.accent, lineWidth: 1)
                    }
                }
            HStack(spacing: 4) {
                Text(file.name).lineLimit(1).truncationMode(.middle)
                    .foregroundStyle(selected ? Palette.accent : Palette.muted)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if record.stars > 0 {
                    HStack(spacing: 2) {
                        Image(systemName: "star.fill")
                        Text("\(record.stars)").monospacedDigit()
                    }
                    .fixedSize().foregroundStyle(Color(red: 1, green: 0.776, blue: 0.439))
                }
            }
            .font(.system(size: 12, weight: selected ? .medium : .regular))
            .frame(height: Self.captionHeight, alignment: .bottom)
        }
        .contentShape(Rectangle())
        .overlay {
            TileInput { event in
                if event.clickCount == 2 {
                    model.show(index)
                } else {
                    model.select(index, extending: event.modifierFlags.contains(.shift),
                                 toggling: event.modifierFlags.contains(.command))
                }
            } dragURLs: {
                selected ? model.actionFiles.map(\.url) : [file.url]
            }
        }
        .overlay(alignment: .topTrailing) {
            if selected || hovered {
                Button { toggle() } label: {
                    Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                        .font(.system(size: 18, weight: .bold))
                        .foregroundStyle(selected ? Palette.accent : .white)
                        .background(.black.opacity(0.7), in: Circle())
                        .frame(width: 32, height: 32).contentShape(Rectangle())
                }.buttonStyle(.plain)
            }
        }
        .onHover { hovered = $0 }
        .help(file.name)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(description(mark: record.mark, stars: record.stars))
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
        .accessibilityAction { model.show(index) }
        .accessibilityAction(named: selected ? "取消选择" : "加入选择") { toggle() }
        .contextMenu { actions }
    }

    private func description(mark: PhotoMark, stars: Int) -> String {
        var labels = [file.name]
        if let raw = file.rawURL { labels.append("配对 RAW，\(raw.lastPathComponent)") }
        if file.kind == .video { labels.append("视频") }
        if mark == .favorite { labels.append("收藏") }
        if mark == .rejected { labels.append("淘汰") }
        labels.append("\(stars) 星")
        return labels.joined(separator: "，")
    }

    @ViewBuilder private var actions: some View {
        Group {
            Button("打开") { perform { model.openSelected() } }
            Divider()
            Button("收藏") { perform { model.mark(.favorite) } }
            Button("标记淘汰") { perform { model.mark(.rejected) } }
            Button("清除标记") { perform { model.mark(.none) } }
            Menu("评分") {
                ForEach(1...5, id: \.self) { stars in
                    Button("\(stars) 星") { perform { model.rate(stars) } }
                }
                Divider()
                Button("清除星级") { perform { model.rate(0) } }
            }
            Divider()
            Button("复制") { perform { model.copySelection() } }
            Button("导出副本…") { perform { model.exportVisible = true } }
            Button("在 Finder 中显示") {
                perform { NSWorkspace.shared.activateFileViewerSelecting(model.actionFiles.map(\.url)) }
            }
        }
    }

    private func toggle() {
        model.select(index, extending: false, toggling: true)
    }

    private func perform(_ action: () -> Void) {
        guard let target = model.selection.files.firstIndex(where: { $0.url == file.url }) else { return }
        if !model.selected.contains(file.url) { model.select(target, extending: false, toggling: false) }
        action()
    }
}

private struct VideoDuration: View {
    let url: URL
    @State private var duration: String?

    var body: some View {
        Text(duration ?? "").font(.system(size: 11, weight: .semibold)).monospacedDigit()
            .padding(.horizontal, 4).frame(height: 18)
            .background(.black.opacity(0.72), in: RoundedRectangle(cornerRadius: 4))
            .opacity(duration == nil ? 0 : 1)
            .task(id: url) {
                duration = nil
                guard let time = try? await AVURLAsset(url: url).load(.duration), time.isNumeric, !Task.isCancelled else { return }
                let seconds = Int(time.seconds.rounded())
                duration = String(format: "%d:%02d", seconds / 60, seconds % 60)
            }
    }
}

private struct TileInput: NSViewRepresentable {
    let click: (NSEvent) -> Void
    let dragURLs: () -> [URL]

    func makeNSView(context: Context) -> MouseView { MouseView() }

    func updateNSView(_ view: MouseView, context: Context) { view.input = self }

    final class MouseView: NSView, NSDraggingSource {
        var input: TileInput?
        private var press: NSEvent?

        override func hitTest(_ point: NSPoint) -> NSView? {
            if let event = NSApp.currentEvent, event.type == .rightMouseDown || event.modifierFlags.contains(.control) {
                return nil
            }
            return super.hitTest(point)
        }

        override func mouseDown(with event: NSEvent) {
            window?.makeFirstResponder(nil)
            press = event
        }

        override func mouseUp(with event: NSEvent) {
            if let press, bounds.contains(convert(event.locationInWindow, from: nil)) { input?.click(press) }
            press = nil
        }

        override func mouseDragged(with event: NSEvent) {
            guard let origin = press?.locationInWindow, let input else { return }
            let point = event.locationInWindow
            guard hypot(point.x - origin.x, point.y - origin.y) >= 4 else { return }
            press = nil
            let cursor = convert(point, from: nil)
            let frame = NSRect(x: cursor.x - 16, y: cursor.y - 16, width: 32, height: 32)
            let icon = NSImage(systemSymbolName: "photo.on.rectangle", accessibilityDescription: nil)
            let items = input.dragURLs().map { url in
                let item = NSDraggingItem(pasteboardWriter: url as NSURL)
                item.setDraggingFrame(frame, contents: icon)
                return item
            }
            guard !items.isEmpty else { return }
            let session = beginDraggingSession(with: items, event: event, source: self)
            session.draggingFormation = .pile
        }

        func draggingSession(_ session: NSDraggingSession, sourceOperationMaskFor context: NSDraggingContext) -> NSDragOperation {
            .copy
        }
    }
}
