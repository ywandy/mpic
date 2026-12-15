import AVKit
import MPicCore
import SwiftUI

struct Viewer: View {
    let model: LibraryModel
    let file: MediaFile
    @State private var nativeFile: URL?
    @State private var showTools = true
    @State private var hideTask: Task<Void, Never>?
    @State private var trackingMenu = false
    @State private var videoControls = false
    @FocusState private var toolFocused: Bool

    var body: some View {
        GeometryReader { geometry in
            HStack(spacing: 0) {
                Group {
                    if file.kind == .video {
                        Movie(model: model, file: file)
                    } else {
                        PhotoCanvas(model: model, file: file, nativeFile: $nativeFile)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .id(file.id)
                if model.inspecting && !model.immersive {
                    Divider()
                    Inspector(model: model, file: file).id(file.id).frame(width: 252)
                }
            }
            .padding(.top, model.immersive ? 0 : 59)
            .padding(.bottom, model.immersive ? 0 : 83)
            .overlay(alignment: .top) {
                toolbar.overlay(alignment: .bottom) { Divider() }
                    .focused($toolFocused)
                    .opacity(toolsVisible ? 1 : 0).allowsHitTesting(toolsVisible)
            }
            .overlay(alignment: .bottom) {
                if !model.immersive { filmstrip.overlay(alignment: .top) { Divider() } }
            }
            .onContinuousHover { phase in
                guard model.immersive else { return }
                if case .active(let point) = phase {
                    videoControls = file.kind == .video && point.y >= geometry.size.height - 100
                    revealTools()
                } else {
                    videoControls = false
                }
            }
        }
        .onChange(of: model.immersive, initial: true) { revealTools() }
        .onChange(of: file.id) { videoControls = false }
        .onReceive(NotificationCenter.default.publisher(for: NSMenu.didBeginTrackingNotification)) { _ in
            trackingMenu = true
        }
        .onReceive(NotificationCenter.default.publisher(for: NSMenu.didEndTrackingNotification)) { _ in
            trackingMenu = false
        }
        .onDisappear { hideTask?.cancel() }
    }

    private var toolsVisible: Bool {
        !model.immersive || showTools || trackingMenu || toolFocused || videoControls
    }

    private func revealTools() {
        hideTask?.cancel()
        showTools = true
        guard model.immersive else { return }
        hideTask = Task {
            try? await Task.sleep(for: .seconds(2))
            if !Task.isCancelled { showTools = false }
        }
    }

    private var toolbar: some View {
        HStack(spacing: 6) {
            Button { model.leaveViewer() } label: {
                Label("图库", systemImage: "square.grid.2x2").frame(height: 36)
            }.buttonStyle(.plain).help("返回图库")
            Spacer(minLength: 8)
            VStack(spacing: 3) {
                Text(model.isClipboard ? "剪贴板" : file.name).font(.headline).lineLimit(1).truncationMode(.middle).help(file.name)
                Text("\(model.selectionOnly ? "仅已选  " : "")\(model.selection.index + 1) / \(model.selection.files.count)")
                    .monospacedDigit().font(.system(size: 12)).foregroundStyle(Palette.muted)
            }.layoutPriority(-1)
            Spacer(minLength: 8)
            if file.kind == .image {
                ToolButton("缩小  −", "minus.magnifyingglass") { model.scale(by: 0.8) }
                    .disabled(!model.actualSize && model.zoom <= 1)
                Button { model.fit() } label: {
                    Text(model.actualSize || model.zoom == 1 ? "适合" : String(format: "%.1f×", model.zoom))
                        .monospacedDigit().frame(width: 46, height: 34)
                }.buttonStyle(.plain).help("适合窗口  ⌘0")
                ToolButton("放大  +", "plus.magnifyingglass") { model.scale(by: 1.25) }.disabled(model.zoom >= 16)
                Button { model.actualSize = true } label: {
                    Text("100%").foregroundStyle(model.actualSize ? Palette.accent : Palette.text)
                        .frame(width: 46, height: 34)
                }.buttonStyle(.plain).disabled(nativeFile != file.url).help("原始像素  100%")
                Divider().frame(height: 18)
            }
            ToolButton("文件信息  ⌘I", "info.circle", active: model.inspecting && !model.immersive) {
                model.inspecting = model.immersive || !model.inspecting
                model.immersive = false
            }
            ToolButton(model.immersive ? "退出沉浸  Esc" : "沉浸  F", "viewfinder", active: model.immersive) {
                model.immersive.toggle()
            }
            ViewerActions(model: model).frame(width: 124)
        }
        .padding(.leading, model.immersive ? 16 : 88).padding(.trailing, 16).frame(height: 58).background(Palette.panel)
    }

    private var filmstrip: some View {
        HStack(spacing: 16) {
            ToolButton("上一项  ←", "chevron.left") { model.move(-1) }.disabled(model.selection.index == 0)
            ScrollViewReader { proxy in
                ScrollView(.horizontal) {
                    LazyHStack(spacing: 10) {
                        ForEach(model.selection.files.indices, id: \.self) { index in
                            let item = model.selection.files[index]
                            let selected = model.selection.index == index
                            let record = model.records.record(for: item)
                            Button { model.show(index) } label: {
                                Thumbnail(file: item, reader: model.thumbnails, selected: selected)
                                    .frame(width: 70, height: 52).opacity(selected ? 1 : 0.77)
                                    .overlay(alignment: .topLeading) {
                                        if record.mark != .none || record.stars > 0 {
                                            HStack(spacing: 3) {
                                                if record.mark != .none { Image(systemName: record.mark == .favorite ? "heart.fill" : "xmark") }
                                                if record.stars > 0 { Image(systemName: "star.fill"); Text("\(record.stars)") }
                                            }.font(.system(size: 10)).padding(3).background(.black.opacity(0.7), in: RoundedRectangle(cornerRadius: 4)).padding(3)
                                        }
                                    }
                            }
                            .buttonStyle(.plain).id(index).help(item.name)
                            .onDrag { NSItemProvider(object: item.url as NSURL) }
                            .accessibilityLabel(item.name).accessibilityAddTraits(selected ? .isSelected : [])
                        }
                    }.padding(.horizontal, 5)
                }
                .scrollIndicators(.hidden)
                .defaultScrollAnchor(.center)
                .onChange(of: model.selection.index, initial: true) { proxy.scrollTo(model.selection.index, anchor: .center) }
            }
            ToolButton("下一项  →", "chevron.right") { model.move(1) }
                .disabled(model.selection.index + 1 >= model.selection.files.count)
        }
        .padding(.horizontal, 16).frame(height: 82).background(Palette.panel)
    }
}

extension View {
    @MainActor func prefetchNeighbors(_ model: LibraryModel, limit: Int, ready: Bool) -> some View {
        let selection = model.selection
        let cache = model.previews
        let indices = ready && !cache.constrained ? [selection.index + 1, selection.index - 1] : []
        let neighbors = indices.compactMap { index -> URL? in
            guard selection.files.indices.contains(index), selection.files[index].kind == .image else { return nil }
            return selection.files[index].url
        }
        let current = selection.current?.url
        return task(id: neighbors, priority: .utility) {
            guard !neighbors.isEmpty else { return }
            try? await Task.sleep(for: .milliseconds(130))
            guard !Task.isCancelled, let current else { return }
            cache.retainNeighbors(Set(neighbors + [current]))
            for url in neighbors {
                guard !Task.isCancelled else { return }
                _ = await cache.preview(url, limit: limit, prefetch: true)
            }
        }
    }
}

private struct Movie: View {
    let model: LibraryModel
    let file: MediaFile
    @Environment(\.displayScale) private var displayScale
    @State private var player: AVPlayer?
    @State private var failed = false
    @State private var ready = false

    var body: some View {
        Group {
            if failed {
                MediaFailure(file: file)
            } else if let player, let item = player.currentItem {
                GeometryReader { geometry in
                    VideoPlayer(player: player)
                        .onReceive(item.publisher(for: \.status)) { status in
                            if status == .failed { failed = true }
                            ready = status == .readyToPlay
                        }
                        .accessibilityLabel(file.name)
                        .prefetchNeighbors(model, limit: PhotoLayout.previewLimit(for: geometry.size, displayScale: displayScale), ready: ready)
                }
            } else {
                ProgressView()
            }
        }
        .task(id: file.id) {
            let asset = AVURLAsset(url: file.url)
            guard (try? await asset.load(.isPlayable)) == true,
                  (try? await asset.loadTracks(withMediaType: .video).isEmpty) == false else {
                failed = true
                return
            }
            guard !Task.isCancelled else { return }
            let movie = AVPlayer(playerItem: AVPlayerItem(asset: asset))
            player = movie
            model.player = movie
        }
        .onDisappear { player?.pause() }
    }
}

struct MediaFailure: View {
    let file: MediaFile

    var body: some View {
        VStack(spacing: 12) {
            Image(systemName: "exclamationmark.triangle").font(.largeTitle).accessibilityHidden(true)
            Text(file.kind == .video ? "无法播放视频" : "无法显示图片").font(.headline)
            Text("请检查文件是否完整、可访问，并确认系统支持此编码。")
                .foregroundStyle(Palette.muted).multilineTextAlignment(.center)
            Button("在 Finder 中显示") { NSWorkspace.shared.activateFileViewerSelecting([file.url]) }
        }.padding()
    }
}
