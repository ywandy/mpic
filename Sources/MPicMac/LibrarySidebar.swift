import MPicCore
import SwiftUI

struct LibrarySidebar: View {
    let model: LibraryModel

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("mpic").font(.system(size: 18, weight: .bold, design: .rounded))
                .frame(maxWidth: .infinity, alignment: .trailing).frame(height: 50).padding(.trailing, 9)
            ScrollView {
                VStack(alignment: .leading, spacing: 4) {
                    heading("快速访问")
                    ForEach(QuickCollection.allCases, id: \.self) { item in
                        let selected = item == model.quick
                        Button { model.browseQuick(item) } label: {
                            HStack(spacing: 9) {
                                Image(systemName: item.icon).frame(width: 18)
                                Text(item.rawValue)
                                Spacer()
                            }.padding(.horizontal, 10).frame(height: 34).contentShape(Rectangle())
                                .foregroundStyle(selected ? Palette.accent : Palette.text)
                                .background(selected ? Palette.accent.opacity(0.14) : .clear, in: RoundedRectangle(cornerRadius: 7))
                        }.buttonStyle(.plain).accessibilityAddTraits(selected ? .isSelected : [])
                        .contextMenu {
                            if item == .recent {
                                Button("清空最近浏览") {
                                    model.records.clearRecent()
                                    if model.quick == .recent { model.refresh() }
                                }
                            }
                        }
                    }
                    heading("文件夹").padding(.top, 16)
                    if let folder = model.folder, !model.isInLibrary(folder) {
                        FolderBranch(model: model, directory: folder, depth: 0)
                        Button("将此文件夹加入图库") { model.add([folder]) }.padding(.leading, 20).padding(.bottom, 8)
                    }
                    ForEach(model.folders, id: \.self) { folder in
                        FolderBranch(model: model, directory: folder, depth: 0)
                    }
                }
            }
            Divider()
            HStack(spacing: 3) {
                Button(action: model.chooseFolders) {
                    Label("添加文件夹", systemImage: "folder.badge.plus").frame(height: 34)
                }.buttonStyle(.plain).help("添加文件夹  ⇧⌘O")
                Spacer(minLength: 0)
                ToolButton("打开文件  ⌘O", "photo.on.rectangle", action: model.chooseFile)
                ToolButton("设置与默认打开方式  ⌘,", "gearshape") { model.settingsVisible = true }
            }.padding(.leading, 6)
        }.padding(.horizontal, 10).padding(.bottom, 8).frame(width: 208).background(Palette.panel)
    }

    private func heading(_ title: String) -> some View {
        Text(title).font(.system(size: 12, weight: .medium)).foregroundStyle(Palette.muted)
            .padding(.leading, 9).padding(.bottom, 3)
    }
}

private struct FolderBranch: View {
    let model: LibraryModel
    let directory: URL
    let depth: Int
    @State private var children: [URL]?
    @State private var expanded = false
    @State private var unavailable = false

    var body: some View {
        let selected = model.folder == directory
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 0) {
                Button { expanded.toggle() } label: {
                    Image(systemName: expanded ? "chevron.down" : "chevron.right")
                        .font(.system(size: 10, weight: .semibold)).frame(width: 20, height: 34).contentShape(Rectangle())
                }.buttonStyle(.plain).accessibilityLabel(expanded ? "折叠" : "展开")
                Button { model.browse(directory) } label: {
                    HStack(spacing: 6) {
                        Image(systemName: unavailable ? "folder.badge.questionmark" : (selected ? "folder.fill" : "folder"))
                        Text(directory.lastPathComponent).lineLimit(1).truncationMode(.middle)
                        Spacer(minLength: 0)
                        if unavailable { Text("离线").font(.caption) }
                    }.padding(.trailing, 5).frame(height: 34).contentShape(Rectangle())
                }.buttonStyle(.plain).accessibilityAddTraits(selected ? .isSelected : [])
            }
            .foregroundStyle(selected ? Palette.accent : Palette.text)
            .background(selected ? Palette.accent.opacity(0.14) : .clear, in: RoundedRectangle(cornerRadius: 7))
            .padding(.leading, CGFloat(min(depth, 5) * 13))
            .help(directory.path)
            .contextMenu {
                Button("在 Finder 中显示") { NSWorkspace.shared.activateFileViewerSelecting([directory]) }
                if model.folders.contains(directory) {
                    Button("从图库移除（保留文件）") { model.remove(directory) }
                } else {
                    Button("固定到图库") { model.add([directory]) }
                }
            }
            if expanded {
                if let children {
                    if children.isEmpty {
                        Text(unavailable ? "请检查磁盘连接或权限" : "没有子文件夹")
                            .foregroundStyle(Palette.muted).font(.caption).padding(.leading, 26)
                    }
                    ForEach(children, id: \.self) { child in
                        FolderBranch(model: model, directory: child, depth: depth + 1)
                    }
                } else { ProgressView().controlSize(.small).padding(.leading, 26) }
            }
        }
        .onChange(of: model.folder, initial: true) {
            if let current = model.folder, current != directory,
               current.path.hasPrefix(directory.path == "/" ? "/" : directory.path + "/") { expanded = true }
        }
        .task(id: expanded) {
            guard expanded else { return }
            let listing = await Task.detached(priority: .userInitiated) { try? Catalog.children(of: directory) }.value
            guard !Task.isCancelled else { return }
            unavailable = listing == nil
            children = listing ?? []
        }
    }
}

struct GalleryFilters: View {
    @Bindable var model: LibraryModel

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("筛选当前范围").font(.headline)
            Picker("标记", selection: $model.query.mark) {
                ForEach(GalleryMark.allCases, id: \.self) { value in Text(value.rawValue).tag(value) }
            }
            Picker("星级", selection: $model.query.stars) {
                Text("不限").tag(0)
                ForEach(1...5, id: \.self) { level in Text("\(level) 星及以上").tag(level) }
            }
            Divider()
            if model.metadataTask != nil {
                HStack { ProgressView().controlSize(.small); Text("正在读取拍摄信息…") }.foregroundStyle(Palette.muted)
            } else {
                condition("相机", values: model.details.values.map(\.camera), selected: $model.query.cameras)
                condition("镜头", values: model.details.values.map(\.lens), selected: $model.query.lenses)
                condition("日期", values: model.details.values.map { $0.taken.map { String($0.prefix(10)) } }, selected: $model.query.dates)
            }
            HStack {
                Button("清除筛选") { model.query = GalleryQuery() }
                Spacer()
                Button("完成") { model.showDetailsFilter = false }.buttonStyle(.borderedProminent)
            }
        }.padding(18).frame(width: 285)
    }

    private func condition(_ label: String, values: [String?], selected: Binding<Set<String>>) -> some View {
        let choices = Set(values.map { $0 ?? "未知" }).sorted()
        let active = selected.wrappedValue
        return HStack {
            Text(label)
            Menu {
                Button("不限") { selected.wrappedValue = [] }
                ForEach(choices, id: \.self) { value in
                    Toggle(value, isOn: Binding(get: { selected.wrappedValue.contains(value) }, set: { enabled in
                        if enabled { selected.wrappedValue.insert(value) } else { selected.wrappedValue.remove(value) }
                    }))
                }
            } label: {
                Text(active.isEmpty ? "不限" : active.sorted().joined(separator: "、")).lineLimit(1)
            }
        }
    }
}
