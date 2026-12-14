import AppKit
import MPicCore
import Observation
import UniformTypeIdentifiers

@MainActor @Observable
final class FileAssociations {
    nonisolated static let formats: [UTType] = (MediaKind.images + MediaKind.videos)
        .compactMap { UTType(filenameExtension: $0) }
        .reduce(into: []) { formats, type in
            if !formats.contains(type) { formats.append(type) }
        }

    private let request: @MainActor (URL, UTType) async throws -> Void
    var message: String?
    var pending = false

    init(request: @escaping @MainActor (URL, UTType) async throws -> Void = { app, type in
        try await NSWorkspace.shared.setDefaultApplication(at: app, toOpen: type)
    }) {
        self.request = request
    }

    func apply(_ type: UTType) async {
        guard !pending, Self.formats.contains(type) else { return }
        pending = true
        message = nil
        defer { pending = false }
        do {
            try await request(Bundle.main.bundleURL, type)
            message = "已将 mpic 设为此格式的默认应用。"
        } catch CocoaError.userCancelled {
            message = "已取消更改。"
        } catch {
            message = "系统未完成更改。可在 Finder 的“显示简介”中设置打开方式。"
        }
    }
}
