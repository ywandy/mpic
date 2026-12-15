import MPicCore
import SwiftUI
import UniformTypeIdentifiers

enum Palette {
    static let canvas = Color(red: 0.082, green: 0.090, blue: 0.098)
    static let panel = Color(red: 0.125, green: 0.137, blue: 0.149)
    static let line = Color(red: 0.220, green: 0.235, blue: 0.251)
    static let text = Color(red: 0.953, green: 0.961, blue: 0.965)
    static let muted = Color(red: 0.675, green: 0.702, blue: 0.725)
    static let accent = Color(red: 0.522, green: 0.875, blue: 0.812)
}

struct RootView: View {
    @Bindable var model: LibraryModel
    @State private var dropping = false

    var body: some View {
        Group {
            if model.viewing, let file = model.displayFile {
                Viewer(model: model, file: file).id(ObjectIdentifier(model.thumbnails))
            } else if model.hasSource || !model.records.favorites.isEmpty || !model.records.rated.isEmpty || !model.records.recent.isEmpty {
                Gallery(model: model).id(ObjectIdentifier(model.thumbnails))
            } else {
                Welcome(model: model)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .foregroundStyle(Palette.text)
        .background(Palette.canvas)
        .tint(Palette.accent)
        .preferredColorScheme(.dark)
        .overlay {
            if dropping {
                RoundedRectangle(cornerRadius: 14).strokeBorder(Palette.accent, lineWidth: 3)
                    .background(Palette.accent.opacity(0.07)).padding(5).allowsHitTesting(false)
            }
        }
        .dropDestination(for: URL.self) { urls, _ in
            guard let first = urls.first, first.isFileURL else { return false }
            model.openFiles(urls)
            return true
        } isTargeted: { dropping = $0 }
        .onChange(of: model.immersive) {
            for button in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] {
                NSApp.mainWindow?.standardWindowButton(button)?.isHidden = model.immersive
            }
        }
        .alert("操作未完成", isPresented: Binding(get: { model.errorMessage != nil }, set: { if !$0 { model.errorMessage = nil } })) {
            Button("好", role: .cancel) {}
        } message: { Text(model.errorMessage ?? "") }
        .sheet(isPresented: $model.settingsVisible) {
            AssociationSheet(model: model)
        }
        .sheet(isPresented: $model.exportVisible) {
            ExportSheet(files: model.actionFiles)
        }
    }
}

struct ToolButton: View {
    let title: String
    let symbol: String
    var active = false
    let action: () -> Void
    @State private var hovered = false

    init(_ title: String, _ symbol: String, active: Bool = false, action: @escaping () -> Void) {
        self.title = title
        self.symbol = symbol
        self.active = active
        self.action = action
    }

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: 16, weight: .medium))
                .foregroundStyle(active ? Palette.accent : Palette.text)
                .frame(width: 36, height: 34)
                .background(hovered || active ? Palette.line : .clear, in: RoundedRectangle(cornerRadius: 7))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
        .help(title)
        .accessibilityLabel(title)
        .accessibilityAddTraits(active ? .isSelected : [])
    }
}

struct ViewerActions: View {
    @Bindable var model: LibraryModel

    var body: some View {
        HStack(spacing: 4) {
            if let file = model.selection.current, !model.isClipboard {
                let record = model.records.record(for: file)
                let liked = record.mark == .favorite
                ToolButton(liked ? "取消收藏  U" : "收藏  P", liked ? "heart.fill" : "heart", active: liked) {
                    model.mark(liked ? .none : .favorite)
                }
                Menu {
                    RatingCommands(model: model)
                    Divider()
                    Toggle("标记后自动下一张", isOn: $model.autoAdvance)
                } label: {
                    HStack(spacing: 3) {
                        Image(systemName: record.mark == .rejected ? "xmark.circle.fill" : record.stars > 0 ? "star.fill" : "star")
                        if record.stars > 0 { Text("\(record.stars)") }
                    }.frame(width: 38, height: 34).foregroundStyle(record.stars > 0 ? Color.yellow : Palette.text)
                }.menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().help("评分与标记")
            }
            Menu {
                if model.selection.current?.rawURL != nil {
                    Button(model.displayFile?.isRaw == true ? "查看 JPG" : "查看 RAW", action: model.switchMember)
                }
                if model.canSplit {
                    Button(model.selection.current?.rawURL != nil ? "分开显示原件" : "重新配对", action: model.togglePairing)
                }
                Button("复制") { model.copySelection() }
                if !model.isClipboard {
                    Button("复制文件路径") { model.copySelection(pathsOnly: true) }
                    Button("复制全部原件") { model.copySelection(originals: true) }
                }
                Button(model.isClipboard ? "另存副本…" : "导出副本…") { model.exportVisible = true }
                Divider()
                Toggle("鼠标滚轮切图", isOn: $model.wheelNavigates)
            } label: {
                Image(systemName: "ellipsis.circle").font(.system(size: 16)).frame(width: 34, height: 34)
            }.menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().help("文件操作")
        }
    }
}

struct RatingCommands: View {
    let model: LibraryModel
    var body: some View {
        ForEach(1...5, id: \.self) { stars in Button("\(stars) 星") { model.rate(stars) } }
        Button("清除评分  0") { model.rate(0) }
        Divider()
        Button("收藏  P") { model.mark(.favorite) }
        Button("淘汰  X") { model.mark(.rejected) }
        Button("清除标记  U") { model.mark(.none) }
        Button("撤销上次标记", action: model.undoMark).disabled(!model.records.canUndo)
    }
}

private struct AssociationSheet: View {
    @Bindable var model: LibraryModel
    @Environment(\.dismiss) private var dismiss
    @State private var service = FileAssociations()
    @State private var format = UTType.jpeg

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("浏览设置").font(.title2.bold())
            Toggle("鼠标滚轮切图（关闭时缩放）", isOn: $model.wheelNavigates)
            Toggle("收藏或淘汰后自动切到下一张", isOn: $model.autoAdvance)
            Toggle("记录图库最近浏览的 100 项", isOn: $model.historyEnabled)
            Divider()
            Text("默认打开方式").font(.title2.bold())
            Text("选择一种文件格式，让 Finder 在双击这类文件时使用 mpic 打开。建议先把 mpic 放到“应用程序”。")
                .foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
            Picker("文件格式", selection: $format) {
                ForEach(FileAssociations.formats, id: \.self) { type in
                    Text((type.preferredFilenameExtension ?? type.identifier).uppercased()).tag(type)
                }
            }
            .disabled(service.pending)
            .onChange(of: format) { service.message = nil }
            if let message = service.message { Text(message).fixedSize(horizontal: false, vertical: true) }
            HStack {
                Spacer()
                Button("关闭") { dismiss() }.keyboardShortcut(.cancelAction)
                Button("设为默认应用") { Task { await service.apply(format) } }.buttonStyle(.borderedProminent)
            }.disabled(service.pending)
        }
        .padding(26).frame(width: 414)
        .interactiveDismissDisabled(service.pending)
    }
}
