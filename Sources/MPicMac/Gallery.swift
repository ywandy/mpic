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
    @Bindable var model: LibraryModel
    @FocusState private var searching: Bool

    var body: some View {
        HStack(spacing: 0) {
            if model.sidebarVisible {
                LibrarySidebar(model: model)
                Divider()
            }
            VStack(spacing: 0) {
                header
                typeBar
                Divider()
                if let message = model.folderError {
                    HStack {
                        Label(message, systemImage: "exclamationmark.triangle").lineLimit(2)
                        Spacer()
                        Button("重试", action: model.refresh)
                        Button("选择位置…", action: model.chooseFolders)
                    }.padding(12).background(Palette.panel)
                }
                if model.selection.files.isEmpty {
                    emptyState
                } else {
                    GalleryGrid(model: model)
                        .simultaneousGesture(TapGesture().onEnded { searching = false })
                }
                Divider()
                footer
            }
        }
        .onChange(of: model.focusSearch, initial: true) {
            if model.focusSearch { searching = true; model.focusSearch = false }
        }
        .onChange(of: model.folder) { searching = false }
        .onChange(of: model.quick) { searching = false }
    }

    private var header: some View {
        HStack(spacing: 8) {
            ToolButton("切换侧栏  ⌃⌘S", "sidebar.left") { model.sidebarVisible.toggle() }
            if let folder = model.folder {
                Menu {
                    ForEach(ancestors(of: folder), id: \.self) { parent in
                        Button(parent.lastPathComponent) { model.browse(parent) }
                    }
                    Divider()
                    Button("在 Finder 中显示") { NSWorkspace.shared.activateFileViewerSelecting([folder]) }
                } label: {
                    Text(model.title).font(.system(size: 17, weight: .semibold)).lineLimit(1).truncationMode(.middle)
                }.menuStyle(.borderlessButton).frame(maxWidth: 210, alignment: .leading).help(folder.path)
            } else {
                Text(model.hasSource ? model.title : "图库").font(.title2.bold()).lineLimit(1)
            }
            Text("\(model.selection.files.count) 项").foregroundStyle(Palette.muted).fixedSize()
            Spacer(minLength: 0)
            HStack(spacing: 5) {
                Image(systemName: "magnifyingglass").foregroundStyle(Palette.muted).accessibilityHidden(true)
                TextField("搜索文件名", text: $model.query.text)
                    .textFieldStyle(.plain).focused($searching).accessibilityLabel("搜索当前范围的文件名")
                    .onSubmit { searching = false }
                    .onExitCommand { model.query.text = ""; searching = false }
                if !model.query.text.isEmpty {
                    Button { model.query.text = "" } label: { Image(systemName: "xmark.circle.fill") }
                        .buttonStyle(.plain).accessibilityLabel("清空搜索")
                }
            }
            .padding(.horizontal, 9).frame(minWidth: 112, idealWidth: 186, maxWidth: 228, minHeight: 31)
            .background(Palette.panel, in: RoundedRectangle(cornerRadius: 8))
            .overlay { RoundedRectangle(cornerRadius: 8).stroke(searching ? Palette.accent : Palette.line) }
            ToolButton("筛选", "line.3.horizontal.decrease.circle", active: model.query.activeCount > 0) {
                model.showDetailsFilter = true
                model.requestMetadata(force: true)
            }.popover(isPresented: $model.showDetailsFilter) { GalleryFilters(model: model) }
            Menu {
                Picker("排序方式", selection: $model.query.sort) {
                    Text("默认顺序").tag(GallerySort?.none)
                    ForEach(GallerySort.allCases, id: \.self) { sort in Text(sort.rawValue).tag(Optional(sort)) }
                }
                Divider()
                Picker("方向", selection: $model.query.descending) {
                    Text("升序").tag(false)
                    Text("降序").tag(true)
                }.disabled(model.query.sort == nil)
            } label: {
                Image(systemName: model.query.descending ? "arrow.down.to.line" : "arrow.up.arrow.down")
                    .font(.system(size: 15)).frame(width: 27, height: 30)
            }.menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().help("排序方式").accessibilityLabel("排序方式")
            Picker("布局", selection: $model.waterfall) {
                Image(systemName: "square.grid.2x2").tag(false).help("网格").accessibilityLabel("网格")
                Image(systemName: "rectangle.split.3x1").tag(true).help("瀑布流").accessibilityLabel("瀑布流")
            }.labelsHidden().pickerStyle(.segmented).frame(width: 76)
        }.padding(.leading, model.sidebarVisible ? 12 : 84).padding(.trailing, 18).frame(height: 58)
    }

    private func ancestors(of folder: URL) -> [URL] {
        var result = [folder]
        var current = folder
        while current.path != "/", !model.folders.contains(current) {
            let parent = current.deletingLastPathComponent()
            guard parent != current, model.isInLibrary(parent) else { break }
            result.append(parent)
            current = parent
        }
        return result
    }

    private var typeBar: some View {
        HStack(spacing: 5) {
            ForEach(GalleryKind.allCases, id: \.self) { kind in
                let active = model.query.kind == kind
                Button { model.query.kind = kind } label: {
                    Text(kind.rawValue).font(.system(size: 12, weight: active ? .semibold : .regular))
                        .padding(.horizontal, 11).frame(height: 26)
                        .foregroundStyle(active ? Palette.accent : Palette.muted)
                        .background(active ? Palette.accent.opacity(0.13) : .clear, in: RoundedRectangle(cornerRadius: 7))
                }.buttonStyle(.plain).accessibilityAddTraits(active ? .isSelected : [])
            }
            if model.query.activeCount > 0 {
                Button("清除筛选 (\(model.query.activeCount))") { model.query = GalleryQuery() }
                    .buttonStyle(.plain).foregroundStyle(Palette.accent).lineLimit(1)
            }
            Spacer(minLength: 0)
            if model.scan != nil {
                ProgressView().controlSize(.small)
                Button("停止", action: model.cancelScan).controlSize(.small)
            } else if model.metadataTask != nil {
                ProgressView().controlSize(.small).help("正在读取文件和拍摄信息")
            }
            if model.folder != nil {
                Toggle("包含子文件夹", isOn: Binding(get: { model.recursive }, set: { model.setRecursive($0) }))
                    .toggleStyle(.checkbox).font(.system(size: 12)).foregroundStyle(Palette.muted).fixedSize()
            }
            ToolButton("刷新  ⌘R", "arrow.clockwise", action: model.refresh)
        }.padding(.horizontal, 18).padding(.bottom, 7)
    }

    private var emptyState: some View {
        let filtered = model.query.activeCount > 0 || model.query.kind != .all || !model.query.text.isEmpty
        return VStack(spacing: 14) {
            if model.scan != nil || model.metadataTask != nil && model.query.usesExif {
                ProgressView("正在读取目录…")
            } else if model.completedSelection {
                Text("已完成本轮选片").font(.headline)
                Button("撤销上次标记", action: model.undoMark).disabled(!model.records.canUndo)
                Button("返回全部项目") { model.completedSelection = false; model.query = GalleryQuery() }
            } else if filtered {
                Image(systemName: "magnifyingglass").font(.largeTitle).accessibilityHidden(true)
                Text("没有符合条件的项目")
                Button("清空搜索和筛选") { model.query = GalleryQuery() }
            } else if let quick = model.quick {
                Image(systemName: quick.icon).font(.largeTitle).accessibilityHidden(true)
                Text("“\(quick.rawValue)”中还没有项目")
                Button("添加文件夹…", action: model.chooseFolders)
            } else {
                Image(systemName: "photo.on.rectangle.angled").font(.largeTitle).accessibilityHidden(true)
                Text(model.folderError == nil ? "此文件夹没有可浏览的媒体" : "目录不可用")
                HStack {
                    if !model.recursive, model.folder != nil { Button("查看子文件夹") { model.setRecursive(true) } }
                    Button("打开文件…", action: model.chooseFile)
                }
            }
        }.foregroundStyle(Palette.muted).frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var footer: some View {
        HStack(spacing: 12) {
            if model.selected.isEmpty {
                Text("\(model.selection.files.count) 项").foregroundStyle(Palette.muted)
                if model.records.canUndo { Button("撤销标记", action: model.undoMark) }
            } else {
                Text("已选 \(model.selected.count) 项").monospacedDigit().foregroundStyle(Palette.muted).lineLimit(1)
                Divider().frame(height: 16)
                Button(action: model.openSelected) { Label("打开", systemImage: "arrow.up.right.square") }
                Button { model.mark(.favorite) } label: { Label("收藏", systemImage: "heart") }
                Menu {
                    RatingCommands(model: model)
                    Divider()
                    if model.canSplit && model.selected.count == 1 {
                        Button(model.selection.current?.rawURL != nil ? "分开显示原件" : "重新配对", action: model.togglePairing)
                    }
                    Button("复制全部原件") { model.copySelection(originals: true) }
                    if model.quick == .recent {
                        Button("从最近浏览中移除") {
                            for file in model.actionFiles { model.records.forgetRecent(file.url) }
                            model.refresh()
                        }
                    }
                } label: { Label("评分", systemImage: "star") }.menuStyle(.borderlessButton).fixedSize()
                Button { model.exportVisible = true } label: { Label("导出副本", systemImage: "square.and.arrow.up") }
            }
            Spacer(minLength: 0)
            Button { model.gridWidth = max(112, model.gridWidth - 14) } label: { Image(systemName: "minus") }.help("缩小缩略图")
            Slider(value: $model.gridWidth, in: 112...280).controlSize(.small).frame(minWidth: 60, maxWidth: 106)
                .accessibilityLabel("缩略图大小")
            Button { model.gridWidth = min(280, model.gridWidth + 14) } label: { Image(systemName: "plus") }.help("放大缩略图")
        }.font(.system(size: 12)).buttonStyle(.plain).padding(.horizontal, 18).frame(height: 48).background(Palette.panel)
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
