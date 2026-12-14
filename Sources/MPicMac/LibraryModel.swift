import AVFoundation
import Foundation
import MPicCore
import Observation

@MainActor @Observable
final class LibraryModel {
    private let defaults: UserDefaults
    private(set) var folders: [URL]
    private(set) var folder: URL?
    private(set) var selection = Selection()
    private(set) var thumbnails = MediaReader()
    private(set) var scan: Task<Void, Never>?
    private(set) var folderError: String?
    var errorMessage: String?
    var viewing = false
    var inspecting = false
    var settingsVisible = false
    @ObservationIgnored weak var player: AVPlayer?
    var gridColumns = 1
    var zoom: CGFloat = 1

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        folders = (defaults.stringArray(forKey: "folders") ?? []).map { URL(fileURLWithPath: $0, isDirectory: true) }
    }

    func restore() {
        guard folder == nil else { return }
        let last = defaults.string(forKey: "lastFolder")
        if let saved = folders.first(where: { $0.path == last }) ?? folders.first {
            browse(saved)
        }
    }

    func add(_ directories: [URL]) {
        let urls = directories.filter(\.isFileURL).map { URL(fileURLWithPath: $0.standardizedFileURL.path, isDirectory: true) }
        for url in urls where !folders.contains(url) { folders.append(url) }
        defaults.set(folders.map(\.path), forKey: "folders")
        if let first = urls.first { browse(first) }
    }

    func remove(_ directory: URL) {
        folders.removeAll { $0 == directory }
        defaults.set(folders.map(\.path), forKey: "folders")
        if directory == folder {
            if let next = folders.first {
                browse(next)
            } else {
                scan?.cancel()
                scan = nil
                folder = nil
                selection = Selection()
                viewing = false
                folderError = nil
                thumbnails = MediaReader()
                defaults.removeObject(forKey: "lastFolder")
            }
        }
    }

    func open(_ url: URL) {
        guard url.isFileURL else {
            errorMessage = "请选择 Mac 上的图片或视频。"
            return
        }
        var isDirectory: ObjCBool = false
        if FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory), isDirectory.boolValue {
            add([url])
            return
        }
        guard let file = MediaFile(url: url.standardizedFileURL) else {
            errorMessage = "无法打开“\(url.lastPathComponent)”。请选择支持的图片或视频格式。"
            return
        }
        load(file.url.deletingLastPathComponent(), opening: file)
    }

    func browse(_ directory: URL) {
        load(directory)
    }

    func refresh() {
        guard let folder else { return }
        load(folder, refreshing: true)
    }

    private func load(_ directory: URL, opening file: MediaFile? = nil, refreshing: Bool = false) {
        scan?.cancel()
        folder = directory
        folderError = nil
        errorMessage = nil
        if folders.contains(directory) { defaults.set(directory.path, forKey: "lastFolder") }
        if !refreshing {
            thumbnails = MediaReader()
            viewing = file != nil
            selection = Selection(files: file.map { [$0] } ?? [])
            zoom = 1
        }
        let worker = Task.detached(priority: .userInitiated) { try Catalog.scan(directory) }
        scan = Task {
            defer { if !Task.isCancelled { scan = nil } }
            do {
                var files = try await withTaskCancellationHandler {
                    try await worker.value
                } onCancel: {
                    worker.cancel()
                }
                guard !Task.isCancelled else { return }
                if let file, !files.contains(file) { files.insert(file, at: 0) }
                if refreshing { thumbnails = MediaReader() }
                selection = Selection(files: files, selected: selection.current?.url)
                if files.isEmpty { viewing = false }
            } catch {
                guard !Task.isCancelled else { return }
                folderError = "无法读取目录。请检查磁盘连接和访问权限，再刷新。"
            }
        }
    }

    func move(_ steps: Int) {
        let previous = selection.index
        selection.move(by: steps)
        if previous != selection.index { zoom = 1 }
    }

    func show(_ index: Int) {
        guard selection.files.indices.contains(index) else { return }
        selection.select(index)
        zoom = 1
        viewing = true
    }

    func scale(by factor: CGFloat) {
        zoom = min(16, max(1, zoom * factor))
    }
}
