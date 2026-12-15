import AVFoundation
import Foundation
import MPicCore
import Observation

@MainActor @Observable
final class LibraryModel {
    private let defaults: UserDefaults
    let records: PhotoRecords
    private(set) var folders: [URL]
    private(set) var folder: URL?
    private(set) var quick: QuickCollection?
    private var temporary = false
    private var explicitFiles = false
    private var clipboard: URL?
    private var contents: [MediaFile] = []
    private var caseSensitive = true
    private var unpaired = Set<URL>()
    private var files: [MediaFile] = []
    private var anchor: URL?
    private var subset: Set<URL>?
    private var returnTarget: URL?
    private var preferredMember: URL?
    private var positions: [String: String]
    private(set) var selected = Set<URL>()
    private(set) var selection = Selection()
    private(set) var thumbnails = MediaReader()
    private(set) var previews = PreviewCache()
    private(set) var scan: Task<Void, Never>?
    private(set) var folderError: String?
    private(set) var recursive = false
    private(set) var metadataTask: Task<Void, Never>?
    private(set) var details: [URL: GalleryDetails] = [:]
    private(set) var aspects: [URL: Double] = [:]
    private var hasExif = false
    private var readingExif = false
    private var generation = 0
    var query = GalleryQuery() {
        didSet {
            guard query != oldValue else { return }
            completedSelection = false
            updateResults()
            requestMetadata()
        }
    }
    var gridColumns = 1
    var gridWidth: Double { didSet { defaults.set(gridWidth, forKey: "gridWidth") } }
    var waterfall: Bool {
        didSet {
            defaults.set(waterfall, forKey: "waterfall")
            requestMetadata()
        }
    }
    var wheelNavigates: Bool { didSet { defaults.set(wheelNavigates, forKey: "wheelNavigates") } }
    var autoAdvance: Bool { didSet { defaults.set(autoAdvance, forKey: "autoAdvance") } }
    var historyEnabled: Bool { didSet { defaults.set(historyEnabled, forKey: "historyEnabled") } }
    var errorMessage: String?
    var viewing = false
    var inspecting = false
    var immersive = false
    var peeking = false
    var actualSize = false
    var zoom: CGFloat = 1
    var settingsVisible = false
    var exportVisible = false
    var sidebarVisible = true
    var focusSearch = false
    var showDetailsFilter = false
    var completedSelection = false
    @ObservationIgnored weak var player: AVPlayer?

    var hasSource: Bool { folder != nil || quick != nil || explicitFiles }
    var isClipboard: Bool { clipboard != nil }
    var title: String { quick?.rawValue ?? folder?.lastPathComponent ?? (isClipboard ? "剪贴板" : "所选文件") }
    var displayFile: MediaFile? {
        guard let current = selection.current else { return nil }
        if let raw = current.rawURL, raw == preferredMember { return MediaFile(url: raw) }
        return current
    }
    var actionFiles: [MediaFile] {
        if viewing { return selection.current.map { [$0] } ?? [] }
        return selection.files.filter { selected.contains($0.url) }
    }
    var canSplit: Bool {
        guard let current = selection.current else { return false }
        return current.rawURL != nil || unpaired.contains(current.url)
    }
    var selectionOnly: Bool { subset != nil }

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        records = PhotoRecords(defaults: defaults)
        folders = (defaults.stringArray(forKey: "folders") ?? []).map { URL(fileURLWithPath: $0, isDirectory: true) }
        positions = defaults.dictionary(forKey: "positions") as? [String: String] ?? [:]
        gridWidth = min(280, max(112, defaults.object(forKey: "gridWidth") as? Double ?? 184))
        waterfall = defaults.bool(forKey: "waterfall")
        wheelNavigates = defaults.bool(forKey: "wheelNavigates")
        autoAdvance = defaults.bool(forKey: "autoAdvance")
        historyEnabled = defaults.object(forKey: "historyEnabled") as? Bool ?? true
    }

    func restore() {
        guard !hasSource else { return }
        let last = defaults.string(forKey: "lastFolder").map { URL(fileURLWithPath: $0, isDirectory: true) }
        if let saved = last.flatMap({ isInLibrary($0) ? $0 : nil }) ?? folders.first { browse(saved) }
    }

    func isInLibrary(_ url: URL) -> Bool {
        folders.contains { url == $0 || url.path.hasPrefix($0.path == "/" ? "/" : $0.path + "/") }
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
        if let folder, !temporary, folder == directory || !isInLibrary(folder) {
            reset()
            defaults.removeObject(forKey: "lastFolder")
            restore()
        }
        positions = positions.filter { isInLibrary(URL(fileURLWithPath: $0.key, isDirectory: true)) }
        defaults.set(positions, forKey: "positions")
        let recursiveFolders = defaults.stringArray(forKey: "recursiveFolders") ?? []
        defaults.set(recursiveFolders.filter { isInLibrary(URL(fileURLWithPath: $0, isDirectory: true)) }, forKey: "recursiveFolders")
    }

    func open(_ url: URL) { openFiles([url]) }

    func openFiles(_ urls: [URL]) {
        let local = urls.filter(\.isFileURL).map(\.standardizedFileURL)
        guard !local.isEmpty else { return }
        let directories = local.filter { $0.hasDirectoryPath || (try? $0.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true }
        if local.count == directories.count { add(directories); return }
        var seen = Set<URL>()
        let items = local.compactMap { url -> MediaFile? in
            guard seen.insert(url).inserted, !directories.contains(url) else { return nil }
            return MediaFile(url: url)
        }
        guard let first = items.first else {
            errorMessage = "请选择支持的图片或视频格式。"
            return
        }
        reset()
        temporary = true
        viewing = true
        preferredMember = first.url
        if local.count == 1 {
            folder = first.url.deletingLastPathComponent()
            replaceFiles([first], focus: first.url)
            loadDirectory(opening: first)
        } else {
            explicitFiles = true
            caseSensitive = items.contains { (try? $0.url.resourceValues(forKeys: [.volumeSupportsCaseSensitiveNamesKey]))?.volumeSupportsCaseSensitiveNames != false }
            replaceFiles(items, focus: first.url)
        }
    }

    func openClipboard(_ url: URL) {
        guard let file = MediaFile(url: url) else { return }
        reset()
        clipboard = url
        temporary = true
        explicitFiles = true
        viewing = true
        replaceFiles([file], focus: url)
    }

    func discardClipboard() {
        if let clipboard { try? FileManager.default.removeItem(at: clipboard) }
        clipboard = nil
    }

    func browse(_ directory: URL) {
        reset()
        folder = directory
        temporary = !isInLibrary(directory)
        if !temporary { defaults.set(directory.path, forKey: "lastFolder") }
        recursive = (defaults.stringArray(forKey: "recursiveFolders") ?? []).contains(directory.path)
        loadDirectory()
    }

    func browseQuick(_ collection: QuickCollection) {
        reset()
        quick = collection
        reloadQuick()
    }

    private func reloadQuick() {
        guard let quick else { return }
        let urls: [URL] = switch quick {
        case .favorites: records.favorites
        case .rated: records.rated
        case .recent: records.recentMembers
        }
        replaceFiles(urls.compactMap { MediaFile(url: $0) }, focus: selection.current?.url)
    }

    private func reset() {
        rememberPosition()
        cancelScan()
        metadataTask?.cancel()
        metadataTask = nil
        discardClipboard()
        folder = nil
        quick = nil
        temporary = false
        explicitFiles = false
        recursive = false
        folderError = nil
        errorMessage = nil
        completedSelection = false
        caseSensitive = true
        viewing = false
        immersive = false
        subset = nil
        returnTarget = nil
        preferredMember = nil
        anchor = nil
        contents = []
        files = []
        selection = Selection()
        selected = []
        details = [:]
        aspects = [:]
        unpaired.removeAll()
        query = GalleryQuery()
        fit()
        thumbnails = MediaReader()
        previews = PreviewCache()
    }

    func refresh() {
        if folder != nil { loadDirectory(refreshing: true) }
        else if quick != nil { reloadQuick() }
        else if explicitFiles {
            thumbnails = MediaReader()
            previews = PreviewCache()
            replaceFiles(contents.compactMap { MediaFile(url: $0.url) }, focus: selection.current?.url)
        }
    }

    func setRecursive(_ value: Bool) {
        guard let folder else { return }
        recursive = value
        if !temporary {
            var paths = Set(defaults.stringArray(forKey: "recursiveFolders") ?? [])
            if value { paths.insert(folder.path) } else { paths.remove(folder.path) }
            defaults.set(Array(paths), forKey: "recursiveFolders")
        }
        refresh()
    }

    func cancelScan() {
        generation += 1
        scan?.cancel()
        scan = nil
    }

    private func loadDirectory(opening file: MediaFile? = nil, refreshing: Bool = false) {
        guard let folder else { return }
        cancelScan()
        folderError = nil
        let token = generation
        let includeChildren = recursive
        let target = file?.url ?? (refreshing ? selection.current?.url : positions[folder.path].map { URL(fileURLWithPath: $0) })
        let partial = file == nil && !refreshing && target == nil
        let worker = Task.detached(priority: .userInitiated) { [weak self] in
            try Catalog.read(folder, recursive: includeChildren) { [weak self] batch in
                guard partial else { return }
                Task { @MainActor in
                    guard let self, self.generation == token, self.scan != nil else { return }
                    self.replaceFiles(batch, focus: nil, final: false)
                }
            }
        }
        scan = Task {
            defer { if generation == token { scan = nil } }
            do {
                var result = try await withTaskCancellationHandler {
                    try await worker.value
                } onCancel: { worker.cancel() }
                guard !Task.isCancelled else { return }
                caseSensitive = result.caseSensitive
                if let file, !result.files.contains(where: { $0.url == file.url }) { result.files.insert(file, at: 0) }
                if result.skipped > 0 { folderError = "有 \(result.skipped) 项无法访问，已跳过。" }
                if refreshing { thumbnails = MediaReader(); previews = PreviewCache() }
                let focus = partial && !viewing && selected.count <= 1 && selection.index == 0 ? target : selection.current?.url ?? target
                replaceFiles(result.files, focus: focus)
                if partial && focus == nil, let current = selection.current { selected = [current.url]; anchor = current.url }
            } catch {
                guard !Task.isCancelled else { return }
                folderError = "无法读取目录。请检查磁盘连接和访问权限。"
            }
        }
    }

    private func replaceFiles(_ items: [MediaFile], focus: URL?, final: Bool = true) {
        metadataTask?.cancel()
        metadataTask = nil
        details = [:]
        aspects = [:]
        hasExif = false
        contents = items
        records.reconcile(items)
        rebuildPairs()
        let firstLoad = selected.isEmpty && selection.current == nil
        updateResults(focus: focus)
        if let current = selection.current, firstLoad || viewing && subset == nil {
            selected = [current.url]
            anchor = current.url
        }
        if final { requestMetadata() }
    }

    private func rebuildPairs() {
        let combined = Catalog.pair(contents, excluding: unpaired, caseSensitive: caseSensitive)
        var conflicts = Set<URL>()
        for item in combined {
            if let raw = item.rawURL, records.conflicts(item.url, raw) { conflicts.insert(item.url) }
        }
        files = conflicts.isEmpty ? combined : Catalog.pair(contents, excluding: unpaired.union(conflicts), caseSensitive: caseSensitive)
    }

    func togglePairing() {
        guard let item = selection.current else { return }
        let focus = displayFile?.url
        if let raw = item.rawURL {
            unpaired.formUnion([item.url, raw])
        } else {
            let stem = item.url.deletingPathExtension().path
            unpaired = unpaired.filter { caseSensitive ? $0.deletingPathExtension().path != stem : $0.deletingPathExtension().path.lowercased() != stem.lowercased() }
        }
        replaceFiles(contents, focus: focus)
        if let current = selection.current { selected = [current.url] }
    }

    func switchMember() {
        guard let pair = selection.current, let raw = pair.rawURL else { return }
        preferredMember = preferredMember == raw ? nil : raw
        fit()
    }

    func requestMetadata(force: Bool = false) {
        let exif = force || query.usesExif || waterfall || showDetailsFilter
        guard !files.isEmpty, exif || query.sort == .size || query.sort == .modified,
              details.count != files.count || (exif && !hasExif),
              metadataTask == nil || (exif && !readingExif) else { return }
        metadataTask?.cancel()
        readingExif = exif
        let batch = files
        let worker = Task.detached(priority: .utility) {
            var result = [URL: GalleryDetails]()
            for file in batch {
                if Task.isCancelled { break }
                result[file.url] = autoreleasepool { GalleryDetails.read(file, exif: exif) }
            }
            return result
        }
        metadataTask = Task {
            let output = await withTaskCancellationHandler { await worker.value } onCancel: { worker.cancel() }
            guard !Task.isCancelled else { return }
            details = output
            aspects = output.compactMapValues(\.aspect)
            hasExif = exif
            metadataTask = nil
            if !viewing { updateResults() }
        }
    }

    private func updateResults(focus: URL? = nil) {
        let target = focus ?? selection.current?.url
        let oldIndex = selection.index
        let matched = files.filter { file in
            query.matches(file, record: records.record(for: file), details: hasExif ? details[file.url] : nil)
        }
        let ordered = query.sorted(matched, details: details)
        let visible = Set(ordered.map(\.url))
        selected.formIntersection(visible)
        let result = subset.map { scope in ordered.filter { scope.contains($0.url) } } ?? ordered
        if result.isEmpty && viewing {
            viewing = false
            immersive = false
            subset = nil
        }
        selection = Selection(files: subset == nil ? ordered : result, selected: target)
        if let target, selection.current?.url != target && selection.current?.rawURL != target {
            selection.select(min(oldIndex, selection.files.count - 1))
        }
        if viewing && subset == nil, let current = selection.current { selected = [current.url] }
    }

    func clearSelection() { selected.removeAll(); anchor = nil }
    func selectAll() { if !viewing { selected = Set(selection.files.map(\.url)) } }

    func select(_ index: Int, extending: Bool, toggling: Bool) {
        guard selection.files.indices.contains(index) else { return }
        let item = selection.files[index]
        if extending, let start = selection.files.firstIndex(where: { $0.url == anchor }) {
            selected = Set(selection.files[min(start, index)...max(start, index)].map(\.url))
        } else {
            anchor = item.url
            if toggling {
                if !selected.insert(item.url).inserted { selected.remove(item.url) }
            } else { selected = [item.url] }
        }
        selection.select(index)
    }

    func openSelected() {
        guard !selected.isEmpty else { return }
        if selected.count > 1 {
            returnTarget = selection.current?.url
            subset = selected
            selection = Selection(files: actionFiles, selected: returnTarget)
        } else if let target = selected.first, let index = selection.files.firstIndex(where: { $0.url == target }) {
            selection.select(index)
        }
        show(selection.index)
    }

    func move(_ steps: Int) {
        let previous = selection.index
        selection.move(by: steps)
        guard selection.index != previous else { return }
        if viewing { didView() }
        else { select(selection.index, extending: false, toggling: false) }
    }

    func show(_ index: Int) {
        guard selection.files.indices.contains(index) else { return }
        selection.select(index)
        viewing = true
        didView()
    }

    private func didView() {
        guard let current = selection.current else { return }
        preferredMember = nil
        fit()
        if subset == nil { selected = [current.url] }
        if historyEnabled, !temporary { records.visit(current) }
    }

    func leaveViewer() {
        guard viewing else { return }
        if isClipboard { reset(); restore(); return }
        viewing = false
        immersive = false
        subset = nil
        preferredMember = nil
        updateResults(focus: returnTarget)
        returnTarget = nil
        anchor = selection.current?.url
        rememberPosition()
    }

    func rememberPosition() {
        guard let folder, !temporary, let current = selection.current else { return }
        positions[folder.path] = current.url.path
        defaults.set(positions, forKey: "positions")
    }

    func mark(_ value: PhotoMark) { change(mark: value) }
    func rate(_ stars: Int) { change(stars: stars) }

    private func change(mark: PhotoMark? = nil, stars: Int? = nil) {
        let items = actionFiles
        guard !items.isEmpty, !isClipboard else { return }
        do {
            let wasViewing = viewing
            let previous = selection.current?.url
            try records.change(items, mark: mark, stars: stars)
            if quick == .favorites || quick == .rated { reloadQuick() } else { updateResults() }
            if wasViewing && !viewing { completedSelection = true }
            if viewing, let mark, mark != .none, autoAdvance, selection.current?.url == previous { move(1) }
            else if viewing && selection.current?.url != previous { didView() }
        } catch { errorMessage = "无法保存本次标记。\(error.localizedDescription)" }
    }

    func undoMark() {
        do {
            let target = try records.undo()
            if quick == .favorites || quick == .rated { reloadQuick() }
            if let target {
                if let subset, !subset.contains(target) { return }
                updateResults(focus: target)
                if let current = selection.current, subset == nil { selected = [current.url] }
                fit()
            }
            completedSelection = false
        } catch { errorMessage = "无法撤销标记。\(error.localizedDescription)" }
    }

    func fit() { zoom = 1; actualSize = false; peeking = false }

    func scale(by factor: CGFloat) {
        actualSize = false
        zoom = min(16, max(1, zoom * factor))
    }
}
