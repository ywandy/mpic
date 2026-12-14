import AVKit
import MPicCore
import SwiftUI

struct Viewer: View {
    let model: LibraryModel
    let file: MediaFile

    var body: some View {
        VStack(spacing: 0) {
            toolbar
            Divider()
            HStack(spacing: 0) {
                Group {
                    if file.kind == .video {
                        Movie(model: model, file: file)
                    } else {
                        Photo(model: model, file: file)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .id(file.id)
                if model.inspecting {
                    Divider()
                    Inspector(file: file).frame(width: 252)
                }
            }
            Divider()
            filmstrip
        }
    }

    private var toolbar: some View {
        HStack(spacing: 6) {
            Button { model.viewing = false } label: {
                Label("图库", systemImage: "square.grid.2x2").frame(height: 36)
            }.buttonStyle(.plain).help("返回图库  Esc")
            Spacer(minLength: 8)
            VStack(spacing: 3) {
                Text(file.name).font(.headline).lineLimit(1).truncationMode(.middle).help(file.name)
                Text("\(model.selection.index + 1) / \(model.selection.files.count)")
                    .monospacedDigit().font(.system(size: 12)).foregroundStyle(Palette.muted)
            }.layoutPriority(-1)
            Spacer(minLength: 8)
            if file.kind == .image {
                ToolButton("缩小  −", "minus.magnifyingglass") { model.scale(by: 0.8) }.disabled(model.zoom <= 1)
                Button { model.zoom = 1 } label: {
                    Text(model.zoom == 1 ? "适合" : String(format: "%.1f×", model.zoom))
                        .monospacedDigit().frame(width: 44, height: 34)
                }.buttonStyle(.plain).help("适合窗口  ⌘0")
                ToolButton("放大  +", "plus.magnifyingglass") { model.scale(by: 1.25) }.disabled(model.zoom >= 16)
                Divider().frame(height: 18)
            }
            ToolButton("文件信息  ⌘I", "info.circle", active: model.inspecting) { model.inspecting.toggle() }
        }
        .padding(.leading, 88).padding(.trailing, 16).frame(height: 58).background(Palette.panel)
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
                            Button { model.show(index) } label: {
                                Thumbnail(file: item, reader: model.thumbnails, selected: selected)
                                    .frame(width: 70, height: 52).opacity(selected ? 1 : 0.77)
                            }
                            .buttonStyle(.plain).id(index).help(item.name)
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

private struct Photo: View {
    let model: LibraryModel
    let file: MediaFile
    @State private var image: CGImage?
    @State private var failed = false
    @State private var offset = CGSize.zero
    @GestureState private var drag = CGSize.zero
    @GestureState private var magnification: CGFloat = 1

    var body: some View {
        Group {
            if let image {
                GeometryReader { geometry in
                    let area = geometry.size
                    let fit = min(area.width / CGFloat(image.width), area.height / CGFloat(image.height))
                    let scale = fit * min(16, max(1, model.zoom * magnification))
                    let size = CGSize(width: CGFloat(image.width) * scale, height: CGFloat(image.height) * scale)
                    Image(image, scale: 1, label: Text(file.name))
                        .resizable().frame(width: size.width, height: size.height)
                        .offset(constrained(drag, image: size, area: area))
                        .frame(width: area.width, height: area.height).clipped().contentShape(Rectangle())
                        .onTapGesture(count: 2) { model.zoom = model.zoom == 1 ? 2 : 1 }
                        .gesture(DragGesture().updating($drag) { value, state, _ in
                            state = value.translation
                        }.onEnded { value in
                            offset = constrained(value.translation, image: size, area: area)
                        })
                        .simultaneousGesture(MagnifyGesture().updating($magnification) { value, state, _ in
                            state = value.magnification
                        }.onEnded { value in model.scale(by: value.magnification) })
                        .onChange(of: model.zoom) { if model.zoom == 1 { offset = .zero } }
                }
            } else if failed {
                MediaFailure(file: file)
            } else {
                ProgressView()
            }
        }
        .task(id: file.id) {
            let decoded = await MediaReader.preview(file.url)
            guard !Task.isCancelled else { return }
            image = decoded
            failed = decoded == nil
        }
    }

    private func constrained(_ delta: CGSize, image: CGSize, area: CGSize) -> CGSize {
        let horizontal = max(0, (image.width - area.width) / 2)
        let vertical = max(0, (image.height - area.height) / 2)
        return CGSize(width: min(horizontal, max(-horizontal, offset.width + delta.width)),
                      height: min(vertical, max(-vertical, offset.height + delta.height)))
    }
}

private struct Movie: View {
    let model: LibraryModel
    let file: MediaFile
    @State private var player: AVPlayer?
    @State private var failed = false

    var body: some View {
        Group {
            if failed {
                MediaFailure(file: file)
            } else if let player, let item = player.currentItem {
                VideoPlayer(player: player)
                    .onReceive(item.publisher(for: \.status)) { status in
                        if status == .failed { failed = true }
                    }
                    .accessibilityLabel(file.name)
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

private struct MediaFailure: View {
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
