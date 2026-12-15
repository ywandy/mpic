import Foundation
import MPicCore
import Testing
@testable import MPicMac

@MainActor
struct BrowsingTests {
    let suite = "mpic.browsing.\(UUID())"
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)

    private func exercise(_ run: (LibraryModel, [URL]) async throws -> Void) async throws {
        let defaults = try #require(UserDefaults(suiteName: suite))
        try FileManager.default.createDirectory(at: root.appendingPathComponent("旅途"), withIntermediateDirectories: true)
        defer {
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: root)
        }
        let urls = ["01.JPG", "01.ARW", "02.mov", "03.jpg", "10.heic", "旅途/03.jpg"].map { root.appendingPathComponent($0) }
        for (index, url) in urls.enumerated() { try Data(repeating: 1, count: index + 1).write(to: url) }
        let model = LibraryModel(defaults: defaults)
        model.add([root])
        await model.scan?.value
        try await run(model, urls)
    }

    @Test func multiFileSessionAndSelectedSubset() async throws {
        try await exercise { model, urls in
            model.openFiles([urls[5], urls[3], urls[1], urls[5]])
            #expect(model.selection.files.map(\.url) == [urls[5], urls[3], urls[1]])
            #expect(model.records.recent.isEmpty)
            model.leaveViewer()
            model.select(0, extending: false, toggling: false)
            model.select(2, extending: false, toggling: true)
            model.openSelected()
            #expect(model.selection.files.map(\.url) == [urls[5], urls[1]])
            model.move(-1)
            model.leaveViewer()
            #expect(model.selected == [urls[5], urls[1]])
            #expect(model.selection.files.count == 3)
            #expect(model.records.recent.isEmpty)
        }
    }

    @Test func filtersNeverActOnHiddenItems() async throws {
        try await exercise { model, urls in
            #expect(model.selection.files.count == 4)
            model.select(0, extending: false, toggling: false)
            model.select(2, extending: true, toggling: false)
            #expect(model.actionFiles.count == 3)
            model.query.kind = .image
            #expect(model.actionFiles.map(\.url) == [urls[0], urls[3]])
            model.query.text = ".arw"
            #expect(model.actionFiles.map(\.url) == [urls[0]])
            model.query = GalleryQuery()
            model.query.sort = .size
            await model.metadataTask?.value
            #expect(model.selection.files.map(\.url) == [urls[0], urls[2], urls[3], urls[4]])
            model.query.descending = true
            #expect(model.selection.current?.url == urls[0])
            model.setRecursive(true)
            await model.scan?.value
            await model.metadataTask?.value
            #expect(model.selection.files.first?.url == urls[5])
        }
    }

    @Test func directRawOpenAndPairControls() async throws {
        try await exercise { model, urls in
            model.open(urls[1])
            await model.scan?.value
            #expect(model.displayFile?.url == urls[1])
            #expect(model.selection.current?.url == urls[0])
            model.leaveViewer()
            model.togglePairing()
            #expect(model.selection.files.count == 5)
            model.togglePairing()
            #expect(model.selection.files.count == 4)
        }
    }

    @Test func markingMovesOnceAndUndoReturnsToOriginal() async throws {
        try await exercise { model, urls in
            model.query.mark = .unmarked
            model.autoAdvance = true
            model.show(0)
            #expect(model.records.recent.first == urls[0])
            model.mark(.favorite)
            #expect(model.selection.current?.url == urls[2])
            model.undoMark()
            #expect(model.selection.current?.url == urls[0])
            model.rate(5)
            model.leaveViewer()
            model.browseQuick(.rated)
            #expect(model.selection.files.count == 1)
            #expect(model.selection.current?.url == urls[0])
        }
    }

    @Test func metadataPendingCannotExpandAnActiveFilter() async throws {
        try await exercise { model, _ in
            model.query.cameras = ["其他相机"]
            model.selectAll()
            #expect(model.actionFiles.isEmpty)
            await model.metadataTask?.value
            #expect(model.selection.files.isEmpty)
            model.refresh()
            await model.scan?.value
            model.selectAll()
            #expect(model.actionFiles.isEmpty)
        }
    }

    @Test func immediateRatingKeepsDirectViewerAndDisallowsReplacement() async throws {
        try await exercise { model, urls in
            model.open(urls[3])
            model.rate(4)
            #expect(model.viewing)
            await model.scan?.value
            try Data([100]).write(to: urls[3], options: .atomic)
            model.mark(.favorite)
            #expect(model.errorMessage != nil)
            #expect(model.records.favorites.isEmpty)
        }
    }

    @Test func recentPreservesPairAndUndoDoesNotExpandSubset() async throws {
        try await exercise { model, urls in
            model.show(0)
            model.leaveViewer()
            model.browseQuick(.recent)
            #expect(model.selection.current?.rawURL == urls[1])
            model.browse(root)
            await model.scan?.value
            model.mark(.favorite)
            model.select(1, extending: false, toggling: false)
            model.select(2, extending: true, toggling: false)
            model.openSelected()
            model.undoMark()
            #expect(model.selection.files.map(\.url) == [urls[2], urls[3]])
        }
    }

    @Test func unavailableDirectoryAndReturnRestoreSelection() async throws {
        try await exercise { model, urls in
            let child = urls[5].deletingLastPathComponent()
            let offline = root.appendingPathComponent("已断开", isDirectory: true)
            model.show(2)
            model.leaveViewer()
            model.browse(child)
            await model.scan?.value
            model.rate(4)
            try FileManager.default.moveItem(at: child, to: offline)
            model.refresh()
            await model.scan?.value
            #expect(model.folderError != nil)
            model.browse(root)
            await model.scan?.value
            #expect(model.selection.current?.url == urls[3])
            try FileManager.default.moveItem(at: offline, to: child)
            model.browse(child)
            await model.scan?.value
            let current = try #require(model.selection.current)
            #expect(model.folderError == nil)
            #expect(model.records.record(for: current).stars == 4)
        }
    }

    @Test func clipboardIsEphemeralAndLastMarkCanBeUndone() async throws {
        try await exercise { model, urls in
            let temporary = root.appendingPathComponent("clipboard.png")
            try Data([7]).write(to: temporary)
            model.openClipboard(temporary)
            model.leaveViewer()
            await model.scan?.value
            #expect(!FileManager.default.fileExists(atPath: temporary.path))
            #expect(model.records.recent.isEmpty)
            #expect(model.folder == root)
            model.query.kind = .video
            model.query.mark = .unmarked
            model.show(0)
            model.mark(.rejected)
            #expect(!model.viewing && model.completedSelection)
            model.undoMark()
            #expect(model.selection.current?.url == urls[2])
            #expect(!model.completedSelection)
        }
    }
}
