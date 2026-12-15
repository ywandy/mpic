import Foundation
#if os(macOS)
import Darwin
#endif

public enum MediaKind: Sendable {
    case image, video

    public static let raw = ["dng", "arw", "cr2", "cr3", "nef", "raf", "rw2"]
    public static let images = ["jpg", "jpeg", "jpe", "png", "gif", "tif", "tiff", "bmp", "dib", "webp", "heic", "heif", "hif", "avif"] + raw
    public static let videos = ["mp4", "mpg4", "mov", "qt", "m4v"]

    public init?(extension suffix: String) {
        switch suffix.lowercased() {
        case let name where Self.images.contains(name): self = .image
        case let name where Self.videos.contains(name): self = .video
        default: return nil
        }
    }
}

public struct MediaFile: Identifiable, Equatable, Sendable {
    public let url: URL
    public let rawURL: URL?
    public let kind: MediaKind
    public var id: URL { url }
    public let name: String
    public var isRaw: Bool { MediaKind.raw.contains(url.pathExtension.lowercased()) }
    #if os(macOS)
    private let version: FileVersion?
    private let rawVersion: FileVersion?

    package var isCurrent: Bool {
        guard let version, version == FileVersion(url) else { return false }
        guard let rawURL else { return true }
        return rawVersion != nil && rawVersion == FileVersion(rawURL)
    }
    #endif

    public init?(url: URL, rawURL: URL? = nil) {
        guard url.isFileURL, let kind = MediaKind(extension: url.pathExtension) else { return nil }
        self.url = url
        self.rawURL = rawURL
        name = url.lastPathComponent
        self.kind = kind
        #if os(macOS)
        version = FileVersion(url)
        rawVersion = rawURL.flatMap(FileVersion.init)
        #endif
    }

    fileprivate init(primary: MediaFile, raw: MediaFile) {
        url = primary.url
        rawURL = raw.url
        kind = primary.kind
        name = primary.name
        #if os(macOS)
        version = primary.version
        rawVersion = raw.version
        #endif
    }
}

#if os(macOS)
private struct FileVersion: Sendable, Equatable {
    let device: dev_t
    let inode: ino_t
    let size: off_t
    let seconds: Int
    let nanoseconds: Int

    init?(_ url: URL) {
        var info = stat()
        guard stat(url.path, &info) == 0 else { return nil }
        device = info.st_dev
        inode = info.st_ino
        size = info.st_size
        seconds = info.st_mtimespec.tv_sec
        nanoseconds = info.st_mtimespec.tv_nsec
    }
}
#endif

public struct DirectoryScan: Sendable {
    public var files: [MediaFile] = []
    public var skipped = 0
    public var caseSensitive = true
    public init() {}
}

public enum Catalog {
    public static func scan(_ directory: URL) throws -> [MediaFile] {
        try read(directory, recursive: false).files
    }

    public static func children(of directory: URL) throws -> [URL] {
        let keys: Set<URLResourceKey> = [.isDirectoryKey, .isSymbolicLinkKey, .isPackageKey]
        let entries = try FileManager.default.contentsOfDirectory(
            at: directory, includingPropertiesForKeys: Array(keys), options: .skipsHiddenFiles
        )
        return entries.compactMap { entry in
            guard let values = try? entry.resourceValues(forKeys: keys), values.isDirectory == true,
                  values.isSymbolicLink != true, values.isPackage != true else { return nil }
            return directory.appendingPathComponent(entry.lastPathComponent, isDirectory: true)
        }.sorted { $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending }
    }

    public static func read(_ directory: URL, recursive: Bool,
                            firstBatch: (@Sendable ([MediaFile]) -> Void)? = nil) throws -> DirectoryScan {
        var result = DirectoryScan()
        #if os(macOS)
        result.caseSensitive = (try? directory.resourceValues(forKeys: [.volumeSupportsCaseSensitiveNamesKey]))?.volumeSupportsCaseSensitiveNames ?? true
        #endif
        var pending = [directory]
        var visited = Set<AnyHashable>()
        var keys: Set<URLResourceKey> = [.isRegularFileKey, .isSymbolicLinkKey]
        if recursive { keys.formUnion([.isDirectoryKey, .isPackageKey, .fileResourceIdentifierKey]) }
        var sent = false
        while let parent = pending.popLast() {
            try Task.checkCancellation()
            let entries: [URL]
            do {
                entries = try FileManager.default.contentsOfDirectory(at: parent, includingPropertiesForKeys: Array(keys), options: .skipsHiddenFiles)
            } catch {
                if parent == directory { throw error }
                result.skipped += 1
                continue
            }
            for entry in entries {
                try Task.checkCancellation()
                guard let values = try? entry.resourceValues(forKeys: keys) else { result.skipped += 1; continue }
                guard values.isSymbolicLink != true else { continue }
                if recursive, values.isDirectory == true, values.isPackage != true {
                    pending.append(parent.appendingPathComponent(entry.lastPathComponent, isDirectory: true))
                } else if values.isRegularFile == true {
                    let url = parent.appendingPathComponent(entry.lastPathComponent, isDirectory: false)
                    guard let file = MediaFile(url: url) else { continue }
                    if recursive, let key = values.fileResourceIdentifier as? AnyHashable, !visited.insert(key).inserted { continue }
                    result.files.append(file)
                    if !sent, result.files.count == 96 {
                        firstBatch?(result.files.sorted(by: earlier))
                        sent = true
                    }
                }
            }
            if recursive, !sent, !result.files.isEmpty {
                firstBatch?(result.files.sorted(by: earlier))
                sent = true
            }
        }
        try Task.checkCancellation()
        result.files.sort(by: earlier)
        return result
    }

    public static func earlier(_ first: MediaFile, _ second: MediaFile) -> Bool {
        let order = first.name.localizedStandardCompare(second.name)
        return order == .orderedSame ? first.url.path < second.url.path : order == .orderedAscending
    }

    public static func pair(_ files: [MediaFile], excluding: Set<URL> = [], caseSensitive: Bool = true) -> [MediaFile] {
        let candidates = files.filter { $0.isRaw || ["jpg", "jpeg", "jpe"].contains($0.url.pathExtension.lowercased()) }
        guard candidates.contains(where: \.isRaw) else { return files }
        let groups = Dictionary(grouping: candidates) { file in
            let stem = file.url.deletingPathExtension().path
            return caseSensitive ? stem : stem.lowercased()
        }
        var pairs = [URL: MediaFile]()
        for group in groups.values where group.count == 2 {
            guard let primary = group.first(where: { !$0.isRaw }), let raw = group.first(where: \.isRaw),
                  !excluding.contains(primary.url), !excluding.contains(raw.url) else { continue }
            let item = MediaFile(primary: primary, raw: raw)
            pairs[primary.url] = item
            pairs[raw.url] = item
        }
        var seen = Set<URL>()
        return files.compactMap { file in
            let item = pairs[file.url] ?? file
            return seen.insert(item.url).inserted ? item : nil
        }
    }
}

public struct Selection: Sendable {
    public let files: [MediaFile]
    public private(set) var index: Int
    public var current: MediaFile? { files.isEmpty ? nil : files[index] }

    public init(files: [MediaFile] = [], selected: URL? = nil) {
        self.files = files
        index = selected.flatMap { url in files.firstIndex { $0.url == url || $0.rawURL == url } } ?? 0
    }

    public mutating func move(by offset: Int) {
        index += min(max(-index, offset), max(0, files.count - 1 - index))
    }

    public mutating func select(_ position: Int) {
        guard files.indices.contains(position) else { return }
        index = position
    }
}
