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
            if model.viewing, let file = model.selection.current {
                Viewer(model: model, file: file).id(ObjectIdentifier(model.thumbnails))
            } else if model.folder != nil {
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
            if urls.allSatisfy(\.hasDirectoryPath) { model.add(urls) } else { model.open(first) }
            return true
        } isTargeted: { dropping = $0 }
        .alert("无法打开文件", isPresented: Binding(get: { model.errorMessage != nil }, set: { if !$0 { model.errorMessage = nil } })) {
            Button("好", role: .cancel) {}
        } message: { Text(model.errorMessage ?? "") }
        .sheet(isPresented: $model.settingsVisible) {
            AssociationSheet()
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

private struct AssociationSheet: View {
    @Environment(\.dismiss) private var dismiss
    @State private var service = FileAssociations()
    @State private var format = UTType.jpeg

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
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
