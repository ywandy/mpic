#if os(macOS)
import Darwin
import Foundation

package struct ExportSource: Sendable {
    package enum Conflict: Sendable {
        case number, skip
    }

    private enum Failure: LocalizedError {
        case unavailable, changed, invalidName

        var errorDescription: String? {
            switch self {
            case .unavailable: "无法核对源文件，请检查磁盘和权限后重新打开导出页。"
            case .changed: "源文件已变更，请重新确认后导出。"
            case .invalidName: "请输入有效的文件名。"
            }
        }
    }

    package let url: URL
    private let snapshot: stat?

    package static func capture(_ urls: [URL]) async -> [ExportSource] {
        var sources: [ExportSource] = []
        for url in urls {
            if Task.isCancelled { break }
            var info = stat()
            let available = url.isFileURL && lstat(url.path, &info) == 0 && info.st_mode & S_IFMT == S_IFREG
            sources.append(ExportSource(url: url, snapshot: available ? info : nil))
        }
        return sources
    }

    private func verify(_ descriptor: Int32) throws {
        guard let snapshot else { throw Failure.unavailable }
        var current = stat()
        guard fstat(descriptor, &current) == 0 else { throw systemError() }
        var path = stat()
        guard lstat(url.path, &path) == 0 else { throw systemError() }
        for info in [current, path] {
            guard snapshot.st_dev == info.st_dev, snapshot.st_ino == info.st_ino,
                  snapshot.st_size == info.st_size,
                  snapshot.st_mtimespec.tv_sec == info.st_mtimespec.tv_sec,
                  snapshot.st_mtimespec.tv_nsec == info.st_mtimespec.tv_nsec,
                  snapshot.st_ctimespec.tv_sec == info.st_ctimespec.tv_sec,
                  snapshot.st_ctimespec.tv_nsec == info.st_ctimespec.tv_nsec else { throw Failure.changed }
        }
    }

    package func copy(to folder: URL, conflict: Conflict, name: String? = nil) async throws -> URL? {
        try Task.checkCancellation()
        let filename = name ?? url.lastPathComponent
        guard !filename.isEmpty, filename != ".", filename != "..", !filename.contains("/"),
              !filename.contains("\0") else { throw Failure.invalidName }
        guard snapshot != nil, folder.isFileURL else { throw Failure.unavailable }
        let source = open(url.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard source >= 0 else { throw systemError() }
        defer { close(source) }
        try verify(source)

        let directory = open(folder.path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard directory >= 0 else { throw systemError() }
        defer { close(directory) }
        var existing = stat()
        if conflict == .skip && fstatat(directory, filename, &existing, AT_SYMLINK_NOFOLLOW) == 0 { return nil }

        let temporary = ".mpic-\(UUID()).partial"
        let output = openat(directory, temporary, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0o600)
        guard output >= 0 else { throw systemError() }
        var published = false
        defer {
            if !published { unlinkat(directory, temporary, 0) }
        }
        let input = FileHandle(fileDescriptor: source, closeOnDealloc: false)
        let writer = FileHandle(fileDescriptor: output, closeOnDealloc: true)
        while let bytes = try input.read(upToCount: 1024 * 1024), !bytes.isEmpty {
            try Task.checkCancellation()
            try writer.write(contentsOf: bytes)
        }
        try writer.synchronize()
        try writer.close()
        try verify(source)

        let basename = (filename as NSString).deletingPathExtension
        let suffix = String(filename.dropFirst(basename.count))
        var candidate = filename
        var number = 2
        while true {
            try Task.checkCancellation()
            if renameatx_np(directory, temporary, directory, candidate, UInt32(RENAME_EXCL)) == 0 {
                published = true
                return folder.appending(component: candidate, directoryHint: .notDirectory)
            }
            guard errno == EEXIST else { throw systemError() }
            if conflict == .skip { return nil }
            candidate = "\(basename) \(number)\(suffix)"
            number += 1
        }
    }

    private func systemError() -> POSIXError {
        POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
    }
}
#endif
