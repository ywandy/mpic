import AppKit
import MPicCore

@MainActor
extension LibraryModel {
    func copySelection(pathsOnly: Bool = false, originals: Bool = false, pasteboard: NSPasteboard = .general) {
        guard actionFiles.allSatisfy(\.isCurrent) else {
            errorMessage = "原文件已更改或离线，请刷新后重新选择。"
            return
        }
        do {
            if viewing && !originals {
                guard let file = displayFile else { return }
                try MediaTransfer.write([file.url], pathsOnly: pathsOnly, asImage: file.kind != .video, to: pasteboard)
            } else {
                let urls = MediaTransfer.urls(for: actionFiles, originals: originals)
                try MediaTransfer.write(urls, pathsOnly: pathsOnly, to: pasteboard)
            }
        } catch {
            errorMessage = "无法复制。\(error.localizedDescription)"
        }
    }

    func paste(from pasteboard: NSPasteboard = .general) {
        do {
            switch try MediaTransfer.read(from: pasteboard) {
            case .files(let urls): openFiles(urls)
            case .image(let url): openClipboard(url)
            }
        } catch {
            errorMessage = "无法粘贴，请复制文件或图片后重试。\(error.localizedDescription)"
        }
    }
}

enum MediaTransfer: Equatable {
    case files([URL])
    case image(URL)

    static func urls(for files: [MediaFile], originals: Bool) -> [URL] {
        var seen = Set<URL>()
        return files.flatMap { file in
            if originals, let raw = file.rawURL { return [file.url, raw] }
            return [file.url]
        }.filter { seen.insert($0).inserted }
    }

    @MainActor
    static func write(_ urls: [URL], pathsOnly: Bool = false, asImage: Bool = false, to board: NSPasteboard) throws {
        guard let first = urls.first else { return }
        let written: Bool
        if pathsOnly {
            board.clearContents()
            written = board.setString(urls.map(\.path).joined(separator: "\n"), forType: .string)
        } else if asImage && urls.count == 1 {
            guard let data = NSImage(contentsOf: first)?.tiffRepresentation else {
                throw CocoaError(.fileReadCorruptFile, userInfo: [NSURLErrorKey: first])
            }
            board.clearContents()
            written = board.setData(data, forType: .tiff)
        } else {
            board.clearContents()
            written = board.writeObjects(urls as [NSURL])
        }
        guard written else { throw CocoaError(.fileWriteUnknown) }
    }

    @MainActor
    static func read(from board: NSPasteboard) throws -> MediaTransfer {
        if let urls = board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL],
           !urls.isEmpty {
            return .files(urls)
        }
        guard let data = board.data(forType: .png) ?? NSImage(pasteboard: board)?.tiffRepresentation,
              let bitmap = NSBitmapImageRep(data: data),
              let png = bitmap.representation(using: .png, properties: [:]) else {
            throw CocoaError(.fileReadUnknown)
        }
        let temporary = FileManager.default.temporaryDirectory.appending(path: "剪贴板-\(UUID()).png")
        try png.write(to: temporary, options: .withoutOverwriting)
        return .image(temporary)
    }
}
