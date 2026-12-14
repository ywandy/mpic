import MPicCore
import SwiftUI

struct Welcome: View {
    let model: LibraryModel

    var body: some View {
        VStack(spacing: 0) {
            Image(nsImage: NSApp.applicationIconImage).resizable().frame(width: 124, height: 124)
                .accessibilityHidden(true)
            Text("mpic").font(.system(size: 30, weight: .bold, design: .rounded))
            Text("将图片、视频或文件夹拖到这里")
                .foregroundStyle(Palette.muted).font(.system(size: 15)).padding(.top, 12)
            HStack(spacing: 12) {
                Button(action: model.chooseFile) {
                    Label("打开文件", systemImage: "photo.on.rectangle").frame(width: 134, height: 42)
                        .foregroundStyle(Palette.canvas).background(Palette.accent, in: RoundedRectangle(cornerRadius: 10))
                }.help("打开文件  ⌘O")
                Button(action: model.chooseFolders) {
                    Label("添加文件夹", systemImage: "folder.badge.plus").frame(width: 134, height: 42)
                        .background(Palette.line, in: RoundedRectangle(cornerRadius: 10))
                }.help("添加文件夹  ⇧⌘O")
            }
            .buttonStyle(.plain).font(.system(size: 14, weight: .medium)).padding(.top, 32)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .overlay(alignment: .topTrailing) {
            ToolButton("默认打开方式  ⌘,", "gearshape") { model.settingsVisible = true }.padding(14)
        }
    }
}

struct Gallery: View {
    let model: LibraryModel

    var body: some View {
        HStack(spacing: 0) {
            sidebar
            Divider()
            VStack(spacing: 0) {
                HStack(spacing: 10) {
                    Text(model.folder?.lastPathComponent ?? "图库").font(.title2.bold()).lineLimit(1)
                        .truncationMode(.middle).help(model.folder?.path ?? "")
                    Text("\(model.selection.files.count) 项").foregroundStyle(Palette.muted).fixedSize()
                    Spacer()
                    ToolButton("刷新目录  ⌘R", "arrow.clockwise", action: model.refresh)
                    ToolButton("打开文件  ⌘O", "photo.on.rectangle", action: model.chooseFile)
                }
                .frame(height: 64).padding(.horizontal, 20)
                if model.scan != nil {
                    ProgressView("正在读取目录…").frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if model.selection.files.isEmpty {
                    emptyState
                } else {
                    grid
                }
            }
        }
    }

    private var sidebar: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 7) {
                Image(nsImage: NSApp.applicationIconImage).resizable().frame(width: 32, height: 32).accessibilityHidden(true)
                Text("mpic").font(.system(size: 19, weight: .semibold, design: .rounded))
            }.padding(.leading, 5).padding(.top, 36).padding(.bottom, 20)
            Text("图库文件夹").font(.system(size: 12, weight: .medium)).foregroundStyle(Palette.muted).padding(.leading, 10)
            ScrollView {
                LazyVStack(spacing: 4) {
                    if let folder = model.folder, !model.folders.contains(folder) {
                        folderRow(folder, temporary: true)
                        Button("加入图库") { model.add([folder]) }.padding(.bottom, 10)
                    }
                    ForEach(model.folders, id: \.self) { folder in folderRow(folder, temporary: false) }
                }
            }
            Divider()
            HStack {
                Button(action: model.chooseFolders) {
                    Label("添加文件夹", systemImage: "folder.badge.plus").frame(height: 36)
                }.buttonStyle(.plain).help("添加文件夹  ⇧⌘O")
                Spacer()
                ToolButton("默认打开方式  ⌘,", "gearshape") { model.settingsVisible = true }
            }.padding(.leading, 8)
        }
        .padding(.horizontal, 12).padding(.bottom, 12).frame(width: 210).background(Palette.panel)
    }

    private func folderRow(_ folder: URL, temporary: Bool) -> some View {
        let selected = model.folder == folder
        return Button { model.browse(folder) } label: {
            HStack(spacing: 9) {
                Image(systemName: selected ? "folder.fill" : "folder").foregroundStyle(selected ? Palette.accent : Palette.muted)
                Text(folder.lastPathComponent).lineLimit(1).truncationMode(.middle)
                Spacer(minLength: 0)
                if temporary { Text("临时").font(.caption).foregroundStyle(Palette.muted) }
            }
            .padding(.horizontal, 10).frame(height: 38).contentShape(Rectangle())
            .background(selected ? Palette.line : .clear, in: RoundedRectangle(cornerRadius: 7))
        }
        .buttonStyle(.plain).help(folder.path).accessibilityAddTraits(selected ? .isSelected : [])
        .contextMenu {
            Button("在 Finder 中显示") { NSWorkspace.shared.activateFileViewerSelecting([folder]) }
            if !temporary { Button("从图库移除（保留文件）") { model.remove(folder) } }
        }
    }

    private var emptyState: some View {
        VStack(spacing: 16) {
            Image(systemName: model.folderError == nil ? "photo.on.rectangle.angled" : "folder.badge.questionmark")
                .font(.system(size: 40, weight: .light)).foregroundStyle(Palette.muted).accessibilityHidden(true)
            Text(model.folderError ?? "此文件夹中没有支持的图片或视频").multilineTextAlignment(.center)
            HStack {
                Button("刷新", action: model.refresh)
                Button("添加文件夹…", action: model.chooseFolders)
            }
        }.frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var grid: some View {
        GeometryReader { geometry in
            let count = max(1, Int((geometry.size.width - 24) / 184))
            let columns = Array(repeating: GridItem(.flexible(), spacing: 14), count: count)
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVGrid(columns: columns, spacing: 20) {
                        ForEach(model.selection.files.indices, id: \.self) { index in
                            let file = model.selection.files[index]
                            let selected = index == model.selection.index
                            Button { model.show(index) } label: {
                                VStack(spacing: 8) {
                                    Thumbnail(file: file, reader: model.thumbnails, selected: selected)
                                        .aspectRatio(1.4, contentMode: .fit)
                                    Text(file.name).lineLimit(1).truncationMode(.middle).font(.system(size: 12))
                                        .foregroundStyle(selected ? Palette.accent : Palette.text)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                }
                            }
                            .buttonStyle(.plain).id(index).help(file.name)
                            .accessibilityLabel(file.name).accessibilityAddTraits(selected ? .isSelected : [])
                            .contextMenu {
                                Button("打开") { model.show(index) }
                                Button("在 Finder 中显示") { NSWorkspace.shared.activateFileViewerSelecting([file.url]) }
                            }
                        }
                    }.padding(.horizontal, 22).padding(.vertical, 6).padding(.bottom, 16)
                }
                .onChange(of: count, initial: true) { model.gridColumns = count }
                .onChange(of: model.selection.index, initial: true) { proxy.scrollTo(model.selection.index) }
            }
        }
    }
}

struct Thumbnail: View {
    let file: MediaFile
    let reader: MediaReader
    let selected: Bool
    @State private var image: CGImage?

    var body: some View {
        Rectangle().fill(Palette.panel)
            .overlay {
                if let image {
                    Image(decorative: image, scale: 1).resizable().scaledToFill()
                } else {
                    Image(systemName: "photo").foregroundStyle(Palette.muted)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 6))
            .overlay(alignment: .bottomLeading) {
                if file.kind == .video {
                    Image(systemName: "play.fill").font(.system(size: 10)).padding(5)
                        .background(.black.opacity(0.65), in: Circle()).padding(5)
                }
            }
            .overlay {
                if selected {
                    RoundedRectangle(cornerRadius: 8).inset(by: -3).stroke(Palette.accent, lineWidth: 2)
                }
            }
            .accessibilityHidden(true)
            .task(id: file.id) {
                image = nil
                let result = await reader.thumbnail(for: file)
                if !Task.isCancelled { image = result }
            }
    }
}
