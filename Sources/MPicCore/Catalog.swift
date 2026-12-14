import Foundation

public enum MediaKind: Sendable {
    case image, video

    public static let images = ["jpg", "jpeg", "jpe", "png", "gif", "tif", "tiff", "bmp", "dib", "webp", "heic", "heif", "hif", "avif", "dng"]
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
    public let kind: MediaKind
    public var id: URL { url }
    public var name: String { url.lastPathComponent }

    public init?(url: URL) {
        guard url.isFileURL, let kind = MediaKind(extension: url.pathExtension) else { return nil }
        self.url = url
        self.kind = kind
    }
}

public enum Catalog {
    public static func scan(_ directory: URL) throws -> [MediaFile] {
        let entries = try FileManager.default.contentsOfDirectory(
            at: directory, includingPropertiesForKeys: [.isRegularFileKey], options: .skipsHiddenFiles
        )
        var files: [MediaFile] = []
        for entry in entries {
            try Task.checkCancellation()
            let url = directory.appendingPathComponent(entry.lastPathComponent, isDirectory: false)
            guard let file = MediaFile(url: url),
                  (try? entry.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true
            else { continue }
            files.append(file)
        }
        return files.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }
}

public struct Selection: Sendable {
    public let files: [MediaFile]
    public private(set) var index: Int
    public var current: MediaFile? { files.isEmpty ? nil : files[index] }

    public init(files: [MediaFile] = [], selected: URL? = nil) {
        self.files = files
        index = files.firstIndex { $0.url == selected } ?? 0
    }

    public mutating func move(by offset: Int) {
        index += min(max(-index, offset), max(0, files.count - 1 - index))
    }

    public mutating func select(_ position: Int) {
        guard files.indices.contains(position) else { return }
        index = position
    }
}
