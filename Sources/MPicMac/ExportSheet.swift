import AppKit
import MPicCore
import SwiftUI

struct ExportSheet: View {
    private enum Outcome {
        case copied(URL), skipped, failed(String)
    }

    @Environment(\.dismiss) private var dismiss
    @State private var files: [MediaFile]
    @State private var snapshots: [ExportSource] = []
    @State private var stale = false
    @State private var destination: URL?
    @State private var originals = false
    @State private var conflict = ExportSource.Conflict.number
    @State private var stem: String
    @State private var job: Task<Void, Never>?
    @State private var confirmed: [ExportSource]?
    @State private var outcomes: [URL: Outcome] = [:]
    @State private var progress = (index: 0, total: 0, file: "")

    init(files: [MediaFile]) {
        _files = State(initialValue: files)
        _stem = State(initialValue: files.first?.url.deletingPathExtension().lastPathComponent ?? "")
    }

    private var sources: [ExportSource] {
        if originals { return snapshots }
        let primary = Set(files.map(\.url))
        return snapshots.filter { primary.contains($0.url) }
    }

    var body: some View {
        let selected = confirmed ?? sources
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Text("导出副本").font(.title2.bold())
                Spacer()
                Text("\(files.count) 项 · \(selected.count) 个文件").monospacedDigit()
            }
            HStack {
                Label(destination?.path ?? "请选择目标文件夹", systemImage: "folder")
                    .lineLimit(1).truncationMode(.middle).help(destination?.path ?? "")
                Spacer()
                if confirmed == nil { Button("选择…", action: chooseFolder) }
            }
            Divider()
            if let job {
                ProgressView(value: Double(progress.index), total: Double(progress.total)) {
                    Text(progress.file).lineLimit(1).truncationMode(.middle)
                } currentValueLabel: {
                    Text("\(progress.index) / \(progress.total)").monospacedDigit()
                }
                HStack {
                    Spacer()
                    Button("取消导出") { job.cancel() }.keyboardShortcut(.cancelAction)
                }
            } else if confirmed != nil {
                results(selected)
            } else {
                confirmation(selected)
            }
        }
        .padding(24)
        .frame(width: 500)
        .interactiveDismissDisabled(job != nil)
        .onDisappear { job?.cancel() }
        .task {
            guard snapshots.isEmpty else { return }
            let captured = await ExportSource.capture(MediaTransfer.urls(for: files, originals: true))
            guard !Task.isCancelled else { return }
            if files.allSatisfy(\.isCurrent) { snapshots = captured }
            else { stale = true }
        }
    }

    @ViewBuilder private func confirmation(_ selected: [ExportSource]) -> some View {
        if files.contains(where: { $0.rawURL != nil }) {
            Picker("导出内容", selection: $originals) {
                Text("主文件").tag(false)
                Text("全部原件（含 RAW）").tag(true)
            }.pickerStyle(.segmented)
        }
        if selected.count == 1, let source = selected.first {
            HStack {
                Text("文件名")
                TextField("文件名", text: $stem)
                Text(".\(source.url.pathExtension)").foregroundStyle(.secondary)
            }
        }
        if selected.count > 1 {
            DisclosureGroup("核对文件清单") {
                List(selected, id: \.url) { source in
                    Text(source.url.path).lineLimit(1).truncationMode(.middle).help(source.url.path)
                }.frame(height: 112)
            }
        }
        Picker("遇到重名", selection: $conflict) {
            Text("自动编号，保留两份").tag(ExportSource.Conflict.number)
            Text("跳过").tag(ExportSource.Conflict.skip)
        }
        Text(stale ? "原文件已更改或离线，请取消导出并刷新。" : selected.isEmpty ? "正在核对源文件…" : "只复制文件，不会覆盖或删除原件。")
            .foregroundStyle(.secondary)
        HStack {
            Spacer()
            Button("取消") { dismiss() }.keyboardShortcut(.cancelAction)
            Button("导出") { run(selected) }
                .keyboardShortcut(.defaultAction)
                .disabled(destination == nil || selected.isEmpty || (selected.count == 1 &&
                    (stem.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || stem.contains("/"))))
        }
    }

    @ViewBuilder private func results(_ selected: [ExportSource]) -> some View {
        let failed = selected.filter { if case .failed = outcomes[$0.url] { return true }; return false }
        let pending = selected.filter { outcomes[$0.url] == nil }
        let skipped = outcomes.values.count { if case .skipped = $0 { return true }; return false }
        let completed = outcomes.count - skipped - failed.count
        Text("完成 \(completed) · 跳过 \(skipped) · 失败 \(failed.count) · 已取消 \(pending.count)")
        List(selected, id: \.url) { source in
            VStack(alignment: .leading, spacing: 4) {
                Text(source.url.path).lineLimit(1).truncationMode(.middle).help(source.url.path)
                switch outcomes[source.url] {
                case .copied(let target): Text("已导出为 \(target.lastPathComponent)")
                case .skipped: Text("已跳过重名文件")
                case .failed(let message): Text(message).foregroundStyle(.red)
                case nil: Text("已取消")
                }
            }.textSelection(.enabled)
        }.frame(height: 180)
        HStack {
            if !failed.isEmpty { Button("仅重试失败项") { run(failed) } }
            if !pending.isEmpty { Button("继续未完成项") { run(pending) } }
            Spacer()
            Button("完成") { dismiss() }.keyboardShortcut(.defaultAction)
        }
    }

    private func chooseFolder() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.canCreateDirectories = true
        panel.prompt = "选择"
        if panel.runModal() == .OK { destination = panel.url }
    }

    private func run(_ batch: [ExportSource]) {
        guard let destination, job == nil, let first = batch.first else { return }
        if confirmed == nil { confirmed = batch }
        let name = confirmed?.count == 1 ? "\(stem).\(first.url.pathExtension)" : nil
        progress = (0, batch.count, first.url.lastPathComponent)
        job = Task {
            defer { job = nil }
            for (index, source) in batch.enumerated() {
                if Task.isCancelled { break }
                progress = (index, batch.count, source.url.lastPathComponent)
                do {
                    let target = try await source.copy(to: destination, conflict: conflict, name: name)
                    outcomes[source.url] = target.map(Outcome.copied) ?? .skipped
                } catch is CancellationError {
                    break
                } catch {
                    outcomes[source.url] = .failed(error.localizedDescription)
                }
            }
        }
    }
}
